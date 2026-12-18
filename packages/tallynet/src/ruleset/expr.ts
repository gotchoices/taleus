/**
 * The expression AST a lift rule set's conditions and arithmetic are carried in.
 *
 * Conditions and expressions are **structured DAG-CBOR nodes, not canonical strings**. Byte
 * stability then comes for free from DAG-CBOR's canonical map ordering — there is no whitespace to
 * normalise, so `and(all(…), any(…))` can never differ by spacing — and the constraint evaluator
 * (ticket `tallynet-rule-set-value-validation`) gets the structured form it needs without a text
 * parser (which AGENTS.md forbids half-baking).
 *
 * The AST is **rigid on node shape** (five kinds, so it round-trips and can be evaluated) but
 * **open on operator vocabulary**: the operator of an `app` node is a bare string. This matches
 * `docs/lift-rules.md` § Open, where whether the vocabulary is a fixed set of building blocks or a
 * small predicate language is still undecided — a new operator needs no new node kind.
 *
 * Examples: `position(e)` is `{ k:'app', op:'position', args:[{k:'sym',v:'e'}] }`; `|voter|` is
 * `{ k:'app', op:'card', args:[{k:'param',v:'voter'}] }`; `expiry + grace + step × position(e)`
 * nests `app` nodes with ops `+` and `×`.
 */

/** One node of a rule-set expression. All numbers are plain integers; fractions use `ratio`. */
export type Expr =
	/** Integer literal. Durations are integer milliseconds and use this kind too. */
	| { k: 'int'; v: number }
	/** Exact rational `[numerator, denominator]`, canonically in lowest terms with denominator > 0. */
	| { k: 'ratio'; v: [number, number] }
	| { k: 'bool'; v: boolean }
	/**
	 * A bare symbol: a role (`participant`, `payee`), a fact kind (`vote.void`), an outcome, an
	 * enum value, the tally variable `e`, or a route constant like `routeLength`. Opaque — never
	 * looked up in `params`.
	 */
	| { k: 'sym'; v: string }
	/** A reference to a declared parameter: its value is looked up at evaluation time. */
	| { k: 'param'; v: string }
	/** Operator application: `position(e)`, `count(f, r)`, `+`, `×`, `>=`, `and`, `or`, … */
	| { k: 'app'; op: string; args: Expr[] }

/* ── construction helpers (used by the fixtures and handy for tests) ─────────────── */

/** `{k:'int'}` literal. */
export function intLit(v: number): Expr {
	return { k: 'int', v }
}

/** `{k:'ratio'}` literal (not reduced here; `canonicalize` puts it in lowest terms). */
export function ratioLit(num: number, den: number): Expr {
	return { k: 'ratio', v: [num, den] }
}

/** `{k:'bool'}` literal. */
export function boolLit(v: boolean): Expr {
	return { k: 'bool', v }
}

/** A bare symbol node. */
export function sym(v: string): Expr {
	return { k: 'sym', v }
}

/** A declared-parameter reference node. */
export function param(v: string): Expr {
	return { k: 'param', v }
}

/** An operator application node. */
export function app(op: string, ...args: Expr[]): Expr {
	return { k: 'app', op, args }
}
