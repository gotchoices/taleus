description: The code that converts money across currencies mid-route (say USD to a CHIP tally) has no test that runs it through a live route search — add one so a future change can't silently break cross-currency payments.
prereq:
files: packages/taleus-core/src/lift/discovery-adapter.ts, packages/taleus-core/src/lift/discovery-adapter.test.ts, packages/taleus-core/src/lift/terms.ts, packages/taleus-core/src/lift/discovery.ts
difficulty: medium
----

## What this is

The TallyNet discovery adapter (`TallynetDiscoveryAdapter`, landed in
`9.206-tallynet-bind-discovery-adapter`) resolves an exchange-rate quote **originator-side**
at every denomination boundary of a route (the adapter's "WRINKLE 3"): `boundaryQuote(...)`
returns `undefined` for a same-denomination boundary (1:1), `null` for a real denomination
change with no resolver (the route then prunes), or a resolved `RateQuote` from the injected
`quotes: TermSource`. That resolved quote is attached to the edge's `convertQuote` and the
backward accumulator (`accumulateRoute`) uses it to cost the route in the source denomination.

### The gap

The adapter's `boundaryQuote` glue has **no adapter-level test that drives a real multi-denom
route through a live `DiscoveryNode`.** Current coverage:

- The `boundaryQuote` → `undefined` branch (single-denomination) is covered by the existing
  adapter tests.
- The pure accumulator's cross-denomination math (`convertBoundary`, quote direction,
  `missing-quote` prune) is covered in `discovery.test.ts` on hand-built `RouteMathEdge`s.
- **Not covered:** the adapter actually wiring a resolved `RateQuote` onto the right edge
  from a returned `Plan.path`, and the `null` → `missing-quote` prune, through a real node
  graph where two hops carry different denominations.

`boundaryQuote` is simple glue over already-tested functions, so risk is low — but WRINKLE 3
is a headline design decision with zero adapter-level coverage, and the direction of the quote
(upstream `From` / downstream `To`) is exactly the kind of thing a future refactor can invert
silently (the inverted-spread bug `assertQuoteDirection` guards against).

### What to add

In `discovery-adapter.test.ts`, drive a route whose hops change denomination (e.g. `O→M` in
`USD`, `M→P` in `CHIP`) through the real `DiscoveryNode` graph, with a stub `TermSource.quote`
injected as `quotes`:

- A resolved quote → one costed `CandidateRoute` whose `sourceUnits` reflect the conversion
  (and whose edge `convertQuote` is the injected quote on the correct, upstream edge).
- No resolver (or `quote` returns `null`) for a real denomination change → the route comes
  back as a `PrunedRoute` with reason `missing-quote`.

The test harness's `wireLift` currently hardcodes `CHIP`; it needs a `denom` parameter so a
hop can advertise a different denomination.

### Scope note

Dormant today (no production caller wires the adapter), and the underlying math is tested —
this is test-coverage hardening of the adapter's glue, so `debt-`.
