description: In the payment viewer's "settle" checklist, the "record reached N of M partners" line shows the full count after a cancelled payment, even when the record only got partway before someone refused.
prereq:
files: packages/tallysim-viewer/src/core/steps.ts, packages/tallysim-viewer/src/core/timeline.ts
difficulty: medium
----

## What's wrong

The step-narration core (`steps.ts`) builds a four-line "settle" checklist for a payment. Its first
line, `recordGoesOut`, is meant to read "reached N of M" — how many of the route's member nodes the
signed record has actually propagated to.

It derives N by counting the route member nodes that have "acted" (phase `promised`/`voted`/`settled`)
in the derived consensus state. That is accurate **while settlement is in flight** and accurate on a
**commit** (a commit does reach the whole route). It is **wrong on a voided (cancelled) lift that
only reached part of the path**: when a lift settles with *any* decision, `timeline.ts` promotes every
distinct route node to the terminal `settled` phase (one `settled` event stands for the whole route).
After a void, every route node therefore reads `settled`, so `recordGoesOut` reports the full node
count regardless of how far the record actually travelled before the refusal.

Reproduced with a hand fixture (4-node path `0→1→2→3`, record pushed only over hop `0→1`, node 1
refuses, lift voids):

```
recordGoesOut: "reached 4 of 4"   ← wrong; the record reached only nodes 0 and 1
promises:      "1 of 3 promised"  ← correct (edge-based: only hop 0 was pushed)
```

The sibling `promises` line is **not** affected: it counts consensus *edges* (`promised`/`committed`/
`released`), and a voided lift releases only the edges a record was actually pushed over — so the edge
set preserves the true reach. Only the node-based `recordGoesOut` is corrupted by the settled-bump.

## Why it is dormant (not an active bug)

- The only bundled void sample (`void.trace.ndjson`) is a **full-reach** void — the record reached all
  four nodes before the refusal — so it reads "reached 4 of 4" correctly by coincidence. No bundled
  sample exercises a partial-reach void.
- `deriveSteps` has no UI consumer yet; the browser panel that will render the checklist lands in
  `tallysim-viewer-task-bottom-ui`. The wrong text only becomes visible once that UI exists **and** a
  partial-reach void trace is loaded.

A `NOTE:` marks the site in `deriveSettle` (steps.ts).

## The constraint, and candidate fixes

The "acted-node" count is **unrecoverable from the post-settlement active set** — once the settled-bump
runs, you cannot tell which nodes genuinely acted. So a fix must change the data available or change the
definition:

- **Redefine `recordGoesOut` to be edge-derived** (like `promises`): count the distinct route nodes that
  are endpoints of a pushed edge (`promised`/`committed`/`released`), mapping each edge's tally index back
  to its route hop via `lift.tallyPath`/`lift.route`. This is exact for commit, void (partial and full),
  and mid-flight — but it **changes the meaning** of N (and would change the existing
  `"reached 1 of 3"` mid-flight expectation in `steps.test.ts`, where only the *sender* has acted after
  the first push). Whether "nodes that handled the record" should count the recipient of an un-acked push
  is the UX decision to settle.
- **Preserve a record-reached marker in `timeline.ts`** that the settled-bump does not overwrite (a
  separate set of nodes that emitted/received a record), and have `steps.ts` read that for N. Keeps the
  current "acted-node" meaning but needs a timeline change.

Pick one, add a partial-reach-void test fixture (and a full-reach-void one) to `steps.test.ts`, and
remove the `NOTE:` at the fix site.
