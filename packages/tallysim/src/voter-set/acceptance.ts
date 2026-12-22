/**
 * Voter-set acceptance: for one payment route, one voting rule, one acceptance test and one trust reading,
 * does a set of voters exist that **every party on the route** would accept? And when yes, which concrete
 * set (chosen by a fixed, documented rule) would a proposer put forward? This is an **oracle-tier**,
 * whole-graph, ground-truth question about network *shape* — it never runs the protocol, and is entirely
 * separate from the protocol-tier refusal gate `refusesStackedVoterSet` (`sim/consensus-resource.ts`).
 *
 * ── Voting rule `{ n, Q, label }` ──────────────────────────────────────────────────────────────────────
 * `n` voters, `Q` of whom must agree to decide (the quorum). Four rules (see {@link votingRule}):
 * `single-referee` (1/1), `3-of-4` (4/3), `5-of-7` (7/5), and `all-participants` — whose `n` and `Q` are
 * **derived per route** from the route length `L` (`n = L`, `Q = floor(2L/3) + 1`) and whose voter set is
 * **fixed to the route parties themselves** (there is nothing to choose).
 *
 * ── Acceptance test ───────────────────────────────────────────────────────────────────────────────────
 * For a party `p` and a candidate voter set `V`, let `u` = how many voters in `V` that `p` does **not** trust
 * (a voter that *is* `p` counts as trusted — self-trust, already baked into the trust reading). The route is
 * accepted iff **every** party satisfies a threshold `u ≤ t`:
 *   - `c7`    — `u < Q`          ⟺  `t = Q − 1`   (C7 as written: untrusted voters cannot form a quorum).
 *   - `split` — `u ≤ 2Q − n − 1` ⟺  `t = 2Q − n − 1` (bound 2 of `tallynet`'s voting-rules findings: any two
 *                quorums share `2Q − n` voters, so the liars must number fewer than that to be unable to split).
 *   - `stall` — `u ≤ n − Q`      ⟺  `t = n − Q`   (untrusted voters cannot withhold a quorum).
 * A **negative** `t` (a degenerate rule/test combination) makes `u ≤ t` unsatisfiable for every party (`u ≥ 0`),
 * so the route is unacceptable — handled naturally by the `need = n − t` formulation below (`need > n` cannot
 * be met since a party trusts at most `n` of the `n` voters).
 *
 * ── Existence search (signature reduction) ────────────────────────────────────────────────────────────
 * The candidate universe for the choosing rules is **every entity** (up to 10,000), so enumerating "choose
 * `n`" directly is intractable. Instead each entity gets an `L`-bit **signature** — bit `j` set iff route
 * party `j` trusts it — because a voter's effect on acceptance depends **only** on its signature. Candidates
 * are grouped by signature (count capped at `n`; never need more than `n` of one type), giving ≤ `2^L`
 * signature types. A bounded DFS over the types then decides whether `n` voters can be chosen so that every
 * party `j` is trusted by at least `n − t` of them (`u_p = n − trusted_p ≤ t`). See {@link evaluateRoute}.
 *
 * ── Nomination-backed trust (route-level, 13.991) ─────────────────────────────────────────────────────
 * One trust reading — `nomination-backed` — is **not** per-party and so does not come in through `trustedFor`.
 * Under the nominator-liability design (`tallynet` findings § *Nominator liability*) a party accepts any voter
 * the route's **proposer** bonds for (its protection comes from its route-tally neighbour's guarantee, not from
 * trusting the voter), and the proposer may bond only voters it holds a tally with. So the universally-accepted
 * voter pool is the proposer's own partners (uniform across every party), and acceptance turns on the
 * *proposer's* degree, not on every party's neighbourhood. This is handled as a route-level branch here (the
 * same way `all-participants` is), selected by passing a {@link NominationBacking}; `trustedFor` is then ignored.
 * See {@link evaluateNominationBacked}.
 *
 * ── No-stall-bond counterfactual (route-level, 13.992) ────────────────────────────────────────────────
 * The same {@link NominationBacking} with `stallBonded: false` selects `nomination-backed-no-stall-bond`: the
 * proposer still picks the same panel and `c7`/`split` are judged by its bond exactly as above, but the `stall`
 * test is instead judged by each party's **own `partners` set** over that panel — the reading in which the bond
 * does *not* cover a stalled vote. It measures what group-voting availability would collapse to if stalls were
 * left uncovered; the chosen § 13.992 design bonds stalls, so `nomination-backed` is the reading it supports and
 * this is the measured "what if it did not". Also handled by {@link evaluateNominationBacked}.
 */

/** A voting rule: `n` voters, quorum `Q` (how many must agree to decide), and a human label. */
export interface VotingRule {
	/** Number of voters in the set. */
	n: number
	/** Quorum: how many of the `n` must agree to decide (commit or void). */
	Q: number
	/** Which named rule this is; `all-participants` is the special route-derived, route-fixed rule. */
	label: VotingRuleLabel
}

/** The four named voting rules the voter-set study sweeps. */
export type VotingRuleLabel = 'single-referee' | '3-of-4' | '5-of-7' | 'all-participants'

/** The special rule whose voter set is the route parties themselves and whose `n`/`Q` derive from route length. */
export const ALL_PARTICIPANTS_LABEL: VotingRuleLabel = 'all-participants'

/** The three acceptance tests, each a threshold on how many untrusted voters a party tolerates. */
export type AcceptanceTest = 'c7' | 'split' | 'stall'

/**
 * The per-route verdict. `exists` is always set; the composition fields are present **only** when a set
 * exists, describing the one concrete {@link VoterSetDecision.chosen} set (the documented tie-break's pick).
 */
export interface VoterSetDecision {
	/** Whether a voter set every route party accepts exists. */
	exists: boolean
	/** The chosen acceptable set (entity ids, ascending), by the documented tie-break; omitted when none exists. */
	chosen?: number[]
	/** Of the chosen voters, how many are parties on the route. */
	onRouteCount?: number
	/** Of the chosen voters, how many are *not* on the route (`= n − onRouteCount`). */
	outsiderCount?: number
	/** Of the chosen voters, how many are in the `wellKnown` hub set. */
	wellKnownCount?: number
}

/**
 * The route-level inputs that select a nomination reading (13.991 / 13.992): the route's proposer and the
 * entities it bonds for (its direct tally partners, from {@link proposerBackedVoters}). When an evaluation is
 * handed one of these, {@link evaluateRoute} ignores `trustedFor` and takes the nomination branch.
 *
 * Two readings share this input, differing only in how the **`stall`** test is judged (`c7`/`split` are the same
 * for both — the proposer's bond covers them):
 * - `stallBonded` omitted or `true` → **`nomination-backed`** (13.991): the proposer's bond also covers a stall,
 *   so `stall` is judged by the proposer's bond like the other tests (uniform `u = max(0, n − proposerDegree)`).
 * - `stallBonded: false` → **`nomination-backed-no-stall-bond`** (13.992 counterfactual): the bond does **not**
 *   cover a stall, so the `stall` test is judged by each party's own `partners` set over the chosen panel
 *   ({@link NominationBacking.partnersOf}). A party is then trusted for a stall only if the voter is genuinely its
 *   own tally partner. The panel the proposer picks is identical to `nomination-backed`'s; only the verdict moves.
 */
export interface NominationBacking {
	/** The proposer entity id — a route endpoint (payee = last party by default; payer = first for the mirror). */
	proposer: number
	/** The voters the proposer bonds for (its direct tally partners) — the pool every route party accepts. */
	backedPool: Set<number>
	/**
	 * Whether the proposer's bond also covers a **stall** (not just a split). Omitted or `true` is
	 * `nomination-backed`; `false` is the `nomination-backed-no-stall-bond` counterfactual, where the `stall` test
	 * falls back to each party's own partner trust. Affects only the `stall` test — `c7`/`split` are bond-judged
	 * either way.
	 */
	stallBonded?: boolean
	/**
	 * Per-party `partners` trust accessor (`p` plus its direct tally partners). **Required only** when
	 * `stallBonded` is `false` and the test is `stall`; never consulted otherwise. Lets the no-stall-bond reading
	 * judge the chosen panel by each party's own partnerships instead of the proposer's bond.
	 */
	partnersOf?: (p: number) => Set<number>
}

/** The largest route length whose `L`-bit signatures fit a 32-bit integer mask (see the DFS tripwire). */
const MAX_ROUTE_BITS = 30

/**
 * Build the {@link VotingRule} for `label` at a given `routeLength` (`L`, the number of parties = hops + 1).
 * Only `all-participants` reads `routeLength`; the other three are fixed sizes. For `all-participants`,
 * `Q = floor(2L/3) + 1` — strictly more than two thirds of the route.
 */
export function votingRule(label: VotingRuleLabel, routeLength: number): VotingRule {
	switch (label) {
		case 'single-referee': {
			return { n: 1, Q: 1, label }
		}
		case '3-of-4': {
			return { n: 4, Q: 3, label }
		}
		case '5-of-7': {
			return { n: 7, Q: 5, label }
		}
		case 'all-participants': {
			return { n: routeLength, Q: Math.floor((2 * routeLength) / 3) + 1, label }
		}
		default: {
			throw new Error(`votingRule: unknown label ${String(label)}`)
		}
	}
}

/**
 * The acceptance threshold `t` for a (rule, test) pair: a party accepts a voter set iff it distrusts at most
 * `t` of the voters. May be negative for a degenerate combination (then the test can never pass — see the
 * module docstring). The study's sanity anchors: `single-referee` gives `t = 0` for all three tests; `3-of-4`
 * gives `c7 = 2`, `split = 1`, `stall = 1`; `5-of-7` gives `c7 = 4`, `split = 2`, `stall = 2`.
 */
export function acceptanceThreshold(rule: VotingRule, test: AcceptanceTest): number {
	switch (test) {
		case 'c7': {
			return rule.Q - 1
		}
		case 'split': {
			return 2 * rule.Q - rule.n - 1
		}
		case 'stall': {
			return rule.n - rule.Q
		}
		default: {
			throw new Error(`acceptanceThreshold: unknown test ${String(test)}`)
		}
	}
}

/** Population count (number of set bits) of a 32-bit integer — the number of route parties a signature trusts. */
function popcount(mask: number): number {
	let count = 0
	let bits = mask
	while (bits !== 0) {
		bits &= bits - 1
		count++
	}
	return count
}

/** Count how many voters in `voterSet` party `p` does **not** trust (`u_p`). */
function untrustedCount(voterSet: Iterable<number>, trusted: Set<number>): number {
	let u = 0
	for (const v of voterSet) {
		if (!trusted.has(v)) {
			u++
		}
	}
	return u
}

/** Classify a chosen set for the composition metric: on-route / outsider / well-known counts. */
function classifyChosen(chosen: number[], routeSet: Set<number>, wellKnown: Set<number>): VoterSetDecision {
	let onRouteCount = 0
	let wellKnownCount = 0
	for (const id of chosen) {
		if (routeSet.has(id)) {
			onRouteCount++
		}
		if (wellKnown.has(id)) {
			wellKnownCount++
		}
	}
	return {
		exists: true,
		chosen,
		onRouteCount,
		outsiderCount: chosen.length - onRouteCount,
		wellKnownCount,
	}
}

/**
 * Decide, for one `route` (entity ids `[payer, …, payee]`), whether a voter set every party accepts exists —
 * and, when it does, return the one concrete set a proposer would put forward (the documented tie-break) plus
 * its composition counts.
 *
 * - `trustedFor(p)` gives party `p`'s trusted-voter set (from `trust.ts`; always includes `p`).
 * - `rule` / `test` fix the thresholds. For `all-participants` the voter set is the route parties themselves
 *   (no search) — `rule.n` must equal `route.length`.
 * - `wellKnown` is the hub set used only for the `wellKnownCount` composition metric (independent of the trust
 *   reading).
 * - `entityCount` is the candidate universe size for the choosing rules (every entity `0 .. entityCount − 1`).
 * - `isEligible` (optional) restricts which entities the choosing rules may **select**: an entity for which it
 *   returns `false` is never grouped and never chosen, but still carries a trust signature (eligibility limits
 *   selection, not trust). Omitted (or all-`true`) it reproduces the unrestricted search **byte-identically** —
 *   the selection-policy tier (`policy.ts`) passes it for its `share-cap` policy. `all-participants` ignores it
 *   (its voters are the route parties; there is nothing to choose).
 * - `nomination` (optional) selects a route-level nomination reading (13.991 / 13.992). When present,
 *   `trustedFor` and `isEligible` are **ignored** and the decision comes from {@link evaluateNominationBacked}:
 *   acceptance is judged against the proposer's bonded pool, not against each party's own trusted set — except
 *   the `stall` test under `nomination.stallBonded === false` (the no-stall-bond counterfactual), which is judged
 *   against each party's own `partners` set (`nomination.partnersOf`) over the proposer's chosen panel.
 */
export function evaluateRoute(
	route: number[],
	trustedFor: (p: number) => Set<number>,
	rule: VotingRule,
	test: AcceptanceTest,
	wellKnown: Set<number>,
	entityCount: number,
	isEligible?: (id: number) => boolean,
	nomination?: NominationBacking,
): VoterSetDecision {
	// NOTE: assumes a simple route (distinct parties). Oracle.shortestRoute always returns a simple BFS-tree
	// path, so the study's call path is safe; a hand-built caller passing a repeated party would OR the same
	// signature bit twice (harmless) but an all-participants chosen.length could then differ from n.
	const L = route.length
	const t = acceptanceThreshold(rule, test)
	const routeSet = new Set(route)

	if (nomination !== undefined) {
		return evaluateNominationBacked(route, rule, test, t, routeSet, wellKnown, entityCount, nomination)
	}
	if (rule.label === ALL_PARTICIPANTS_LABEL) {
		return evaluateAllParticipants(route, trustedFor, rule, t, routeSet, wellKnown)
	}
	return evaluateChoosingRule(route, trustedFor, rule, t, L, routeSet, wellKnown, entityCount, isEligible)
}

/**
 * The two nomination readings (13.991 / 13.992): acceptance judged against the route proposer's bonded pool, not
 * each party's own trusted set. The pool is `nomination.backedPool` — the proposer's direct tally partners —
 * and **every** route party accepts a pool voter (its route-tally neighbour's guarantee covers it), so a pool
 * voter costs no party a distrust. Any panel slot the pool cannot fill is a voter no party trusts through the
 * proposer, so it costs **every** party exactly one distrust: `u = max(0, n − proposerDegree)`, uniform across
 * the route. The route is acceptable iff that `u ≤ t`. Acceptance therefore depends on the *proposer's* degree
 * alone — the clean structural fact this reading exists to measure.
 *
 * `nomination.stallBonded === false` selects the **no-stall-bond counterfactual** (`nomination-backed-no-stall-
 * bond`, 13.992): the panel the proposer picks is identical, and `c7`/`split` are judged by the bond exactly as
 * above, but the **`stall`** test is judged by each party's own `partners` set (`nomination.partnersOf`) over
 * that panel — a party is trusted for a stall only if the voter is genuinely its own tally partner. That is the
 * reading in which the panel-picker's bond does not cover a held-credit stall. See the module docstring.
 *
 * Two corners (bonded reading):
 * - **`all-participants`** — the voters are fixed to the route parties, and under the chain guarantee every
 *   route party is itself on the chain, so every party accepts every route-party voter (`u = 0`): acceptable on
 *   every route (its threshold `t` is always ≥ 0). This is a correct degenerate, not a bug. Under the no-stall-
 *   bond reading the `stall` test instead judges the route-party panel by each party's own `partners` set — so
 *   that corner collapses to exactly `partners`/`all-participants`/`stall`, not the degenerate `u = 0`.
 * - **The chosen set** — pool members first (lowest id, matching the engine's tie-break), then the lowest-id
 *   **route parties** fill any shortfall (and only then outsiders, if the route is exhausted). Shortfall slots
 *   are drawn route-locally on purpose: it keeps the chosen set spread across the graph (each proposer names its
 *   own partners), so the concentration metric measures the real structural spread rather than a fixed filler.
 *   The acceptance decision above does not depend on this pick — it is the composition/concentration witness.
 */
function evaluateNominationBacked(
	route: number[],
	rule: VotingRule,
	test: AcceptanceTest,
	t: number,
	routeSet: Set<number>,
	wellKnown: Set<number>,
	entityCount: number,
	nomination: NominationBacking,
): VoterSetDecision {
	// Only the `stall` test moves under the no-stall-bond reading; c7/split are bond-judged for both readings.
	const noBondStall = nomination.stallBonded === false && test === 'stall'

	if (rule.label === ALL_PARTICIPANTS_LABEL) {
		if (rule.n !== route.length) {
			throw new Error(
				`evaluateRoute: all-participants rule n=${String(rule.n)} must equal route length ${String(route.length)}`,
			)
		}
		const chosen = [...routeSet].sort((a, b) => a - b)
		if (noBondStall) {
			// No stall bond: judge the route-party panel by each party's own partners (⇒ partners/all-participants/
			// stall), not the degenerate u = 0. Without a bond a route party is trusted for a stall only as a partner.
			return acceptPanelByPartners(route, chosen, routeSet, wellKnown, t, nomination)
		}
		// Bonded: voters are the route parties; the guarantee chain covers the whole route, so u = 0 for all. The
		// guard is defensive — all-participants' threshold is always ≥ 0, so this branch is reached as `exists: true`.
		if (t < 0) {
			return { exists: false }
		}
		return classifyChosen(chosen, routeSet, wellKnown)
	}

	const { n } = rule
	if (entityCount < n) {
		return { exists: false } // fewer candidate entities than the set needs ⇒ no size-n set exists
	}
	// Pool = the proposer's bonded partners, lowest id first. `u = shortfall` for every party (a pool voter
	// costs no distrust; every shortfall slot costs one), so the bonded acceptance is simply `shortfall ≤ t`.
	const poolMembers = [...nomination.backedPool].sort((a, b) => a - b)
	const fromPool = Math.min(n, poolMembers.length)
	const shortfall = n - fromPool

	if (noBondStall) {
		// The proposer still builds the same panel, but without a stall bond each party judges it by its own
		// partners — so a low-degree proposer's partner-heavy panel is distrusted by the far route parties.
		const chosen = buildNominationPanel(poolMembers, fromPool, n, routeSet, entityCount)
		return acceptPanelByPartners(route, chosen, routeSet, wellKnown, t, nomination)
	}
	if (shortfall > t) {
		return { exists: false } // bonded: u = shortfall exceeds the threshold, equally for every party
	}
	const chosen = buildNominationPanel(poolMembers, fromPool, n, routeSet, entityCount)
	return classifyChosen(chosen, routeSet, wellKnown)
}

/**
 * Build the proposer's chosen panel: the `fromPool` lowest-id bonded partners first, then the lowest-id **route
 * parties** fill any shortfall (and only then the lowest-id remaining entities). Identical for both nomination
 * readings — only the accept/reject verdict over this panel differs. Returns the panel sorted ascending.
 */
function buildNominationPanel(
	poolMembers: number[],
	fromPool: number,
	n: number,
	routeSet: Set<number>,
	entityCount: number,
): number[] {
	const chosen = poolMembers.slice(0, fromPool)
	const chosenSet = new Set<number>(chosen)
	// NOTE: shortfall slots fill route-locally first (route parties, lowest id), then the lowest-id remaining
	// entities — NOT a fixed global-lowest id. This is deliberate: a fixed outsider filler would appear in every
	// shortfall route's chosen set and spike the concentration metric artificially. Route-local filling keeps the
	// chosen set spread with the route, so concentration measures the real spread of proposers' partners. If this
	// is ever changed to a fixed filler, expect top-voter share to jump (see the experiment README's concentration
	// NOTE). When shortfall > 0 the whole pool is already taken, so no filler double-counts a pool member.
	for (const party of [...routeSet].sort((a, b) => a - b)) {
		if (chosen.length >= n) {
			break
		}
		if (!chosenSet.has(party)) {
			chosen.push(party)
			chosenSet.add(party)
		}
	}
	for (let id = 0; id < entityCount && chosen.length < n; id++) {
		if (!chosenSet.has(id)) {
			chosen.push(id)
			chosenSet.add(id)
		}
	}
	chosen.sort((a, b) => a - b)
	return chosen
}

/**
 * The no-stall-bond `stall`-test acceptance over an already-chosen panel: every route party must distrust at
 * most `t` of the panel judged by its **own** `partners` set (`nomination.partnersOf`), exactly as the per-party
 * readings do — the bond gives no cover in a stall. Returns the classified panel when every party clears `t`,
 * else `{ exists: false }`. Requires `nomination.partnersOf` (a wiring bug if absent for this reading).
 */
function acceptPanelByPartners(
	route: number[],
	chosen: number[],
	routeSet: Set<number>,
	wellKnown: Set<number>,
	t: number,
	nomination: NominationBacking,
): VoterSetDecision {
	const partnersOf = nomination.partnersOf
	if (partnersOf === undefined) {
		throw new Error(
			'evaluateRoute: nomination-backed-no-stall-bond needs a `partnersOf` accessor to judge the stall test; none was threaded in',
		)
	}
	for (const p of route) {
		if (untrustedCount(chosen, partnersOf(p)) > t) {
			return { exists: false }
		}
	}
	return classifyChosen(chosen, routeSet, wellKnown)
}

/**
 * `all-participants`: the voter set is fixed to the route parties, so there is nothing to search — just test
 * every party against that set. `rule.n` must equal the route length (the caller builds the rule with this
 * route's length).
 */
function evaluateAllParticipants(
	route: number[],
	trustedFor: (p: number) => Set<number>,
	rule: VotingRule,
	t: number,
	routeSet: Set<number>,
	wellKnown: Set<number>,
): VoterSetDecision {
	if (rule.n !== route.length) {
		throw new Error(
			`evaluateRoute: all-participants rule n=${String(rule.n)} must equal route length ${String(route.length)}`,
		)
	}
	for (const p of route) {
		if (untrustedCount(route, trustedFor(p)) > t) {
			return { exists: false }
		}
	}
	// Voters are the (distinct) route parties; a simple route has no repeats, so chosen.length === n.
	const chosen = [...routeSet].sort((a, b) => a - b)
	return classifyChosen(chosen, routeSet, wellKnown)
}

/**
 * A choosing rule (`single-referee` / `3-of-4` / `5-of-7`): choose `n` voters from the whole entity universe.
 * Uses signature reduction + a pruned DFS (see the module docstring and {@link searchSignatures}). An optional
 * `isEligible` predicate removes entities from the **candidate** universe only (they are never grouped, so
 * never chosen); the signature-building loop is untouched — an ineligible entity still carries trust bits, it
 * just cannot be selected. With the predicate omitted the grouping, search order and chosen set are
 * byte-identical to the unrestricted search.
 */
function evaluateChoosingRule(
	route: number[],
	trustedFor: (p: number) => Set<number>,
	rule: VotingRule,
	t: number,
	L: number,
	routeSet: Set<number>,
	wellKnown: Set<number>,
	entityCount: number,
	isEligible?: (id: number) => boolean,
): VoterSetDecision {
	const { n } = rule
	if (entityCount < n) {
		return { exists: false } // fewer candidate entities than the set needs ⇒ no size-n set exists
	}
	if (L > MAX_ROUTE_BITS) {
		// NOTE (tripwire): signatures are 32-bit integer masks, so a route of more than 30 parties would
		// overflow the bit budget (and 2^L signature types / the DFS would already be intractable long before
		// then). Routes are bounded by the depth bound + 1 and stay short in practice, so this never fires in
		// the study. If a future study raises the depth bound that far, widen the mask representation and bound
		// the signature count — and the runner must shrink the cell (parent plan's Cost edge case).
		throw new Error(`evaluateRoute: route length ${String(L)} exceeds the ${String(MAX_ROUTE_BITS)}-bit signature budget`)
	}

	// Per-entity signature: bit j set iff route party j trusts the entity. Built by OR-ing each party's bit
	// into every entity it trusts — O(Σ_p |trustedFor(p)|), not O(entityCount · L).
	const signatureOf = new Int32Array(entityCount)
	for (let j = 0; j < L; j++) {
		const bit = 1 << j
		for (const id of trustedFor(route[j])) {
			if (id >= 0 && id < entityCount) {
				signatureOf[id] |= bit
			}
		}
	}

	// Group candidates by signature, keeping the lowest-id candidates (ascending), capped at n per type: a
	// voter's effect depends only on its signature, and we never need more than n of one type.
	const idsByMask = new Map<number, number[]>()
	for (let id = 0; id < entityCount; id++) {
		if (isEligible !== undefined && !isEligible(id)) {
			continue // ineligible: never grouped, so never chosen (it still carries a signature above)
		}
		const mask = signatureOf[id]
		let ids = idsByMask.get(mask)
		if (ids === undefined) {
			ids = []
			idsByMask.set(mask, ids)
		}
		if (ids.length < n) {
			ids.push(id)
		}
	}

	const taken = searchSignatures(idsByMask, L, n, t)
	if (taken === undefined) {
		return { exists: false }
	}

	// Materialise: the lowest-id candidates of each taken signature type, then sorted ascending overall.
	const chosen: number[] = []
	for (const [mask, count] of taken) {
		const ids = idsByMask.get(mask) as number[]
		for (let k = 0; k < count; k++) {
			chosen.push(ids[k])
		}
	}
	chosen.sort((a, b) => a - b)
	return classifyChosen(chosen, routeSet, wellKnown)
}

/**
 * The existence search: can `n` voters be chosen (respecting per-signature availability) so that every route
 * party `j` is trusted by at least `need = n − t` of them? Returns, as `Map<mask, count>`, the **first
 * feasible** assignment the DFS finds — or `undefined` when none exists.
 *
 * Signature types are iterated in a **fixed order** — most route-parties-trusting first (higher popcount),
 * ties by smaller bitmask — and at each type the DFS tries to take **as many as possible first**. This makes
 * the first feasible assignment deterministic *and* biased toward widely-trusted voters: it is the set a
 * prudent proposer would put forward, not a neutral random pick, so the composition/concentration metrics are
 * read against this rule. Pruning: a branch dies when any party can no longer reach `need`
 * (`trusted[j] + remaining < need`), or when the remaining signature types cannot supply `remaining` voters.
 */
function searchSignatures(
	idsByMask: Map<number, number[]>,
	L: number,
	n: number,
	t: number,
): Map<number, number> | undefined {
	const need = n - t // each party must be trusted by at least this many chosen voters (u_p = n − trusted_p ≤ t)

	// NOTE (tripwire): this DFS enumerates over at most 2^L signature types with a per-mask branching of up to
	// n. It is cheap today because routes are short (L bounded by the depth bound + 1, so 2^L stays small) and
	// n ≤ 7, and the two prunes below cut hard. If a future study raises the depth bound so 2^L balloons, or
	// raises n far, this can blow up — bound the signature count (or n) here, and the runner must shrink the
	// cell accordingly (parent plan's Cost edge case). The 32-bit mask budget is guarded separately in
	// evaluateChoosingRule.

	// Signature types in the fixed preference order, with their availability (capped at n) and the popcount
	// bit set of each — materialised once so the DFS is a plain integer loop.
	const masks = [...idsByMask.keys()].sort((a, b) => popcount(b) - popcount(a) || a - b)
	const avail = masks.map((mask) => (idsByMask.get(mask) as number[]).length)
	// Suffix availability: how many voters masks[mi..] can still supply, for the "cannot place enough" prune.
	const suffixAvail = new Array<number>(masks.length + 1).fill(0)
	for (let mi = masks.length - 1; mi >= 0; mi--) {
		suffixAvail[mi] = suffixAvail[mi + 1] + avail[mi]
	}

	const trusted = new Int32Array(L) // chosen-so-far count trusting each party j
	const taken = new Map<number, number>()

	const dfs = (mi: number, remaining: number): boolean => {
		// Prune: can any party still reach `need`? (Max extra a party can gain is `remaining`.)
		for (let j = 0; j < L; j++) {
			if (trusted[j] + remaining < need) {
				return false
			}
		}
		if (remaining === 0) {
			return true // all parties already satisfied by the prune above
		}
		if (mi >= masks.length || remaining > suffixAvail[mi]) {
			return false // out of signature types, or too few voters left to place
		}

		const mask = masks[mi]
		const maxTake = Math.min(avail[mi], remaining)
		// Take as many as possible first (favour widely-trusted voters), down to none.
		for (let take = maxTake; take >= 0; take--) {
			if (take > 0) {
				addTrust(trusted, mask, take)
				taken.set(mask, take)
			}
			if (dfs(mi + 1, remaining - take)) {
				return true
			}
			if (take > 0) {
				addTrust(trusted, mask, -take)
				taken.delete(mask)
			}
		}
		return false
	}

	return dfs(0, n) ? taken : undefined
}

/** Add `delta` (may be negative, to undo) to every party bit set in `mask`. */
function addTrust(trusted: Int32Array, mask: number, delta: number): void {
	let bits = mask
	while (bits !== 0) {
		const lowest = bits & -bits
		const j = 31 - Math.clz32(lowest) // exact integer bit index of the single set bit `lowest`
		trusted[j] += delta
		bits ^= lowest
	}
}
