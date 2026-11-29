description: The live viewer's "Harm by distance" panel flashes a red ✗ "harm reached beyond the fault" warning on perfectly normal payments that simply didn't go through — exactly the opposite of what it should say.
prereq:
files: packages/tallysim-viewer/src/live/controls.ts (appendHarmByHop ~line 1074), packages/tallysim-viewer/src/core/outcome-detail.ts (harmByHop + HarmByHop.contained doc), packages/tallysim-viewer/src/core/outcome-detail.test.ts (the "clean void" case mislabels the input), packages/tallysim-viewer/docs/ux.md (§ Step 5), packages/tallysim-viewer/docs/design.md (§ Browser-side outcome checks)
difficulty: medium
----

## What's wrong

The step-5 "Harm by distance" panel added by `tallysim-viewer-live-faults-oracle` shows a pass/fail mark:
**✓ "no harm beyond the fault's direct partners (hop 2+)"**, or **✗** when it judges containment broken. The
whole point of the feature is to *demonstrate* the lift-containment principle (a byzantine actor can only harm
itself and its direct tally partners, never an entity two or more hops away). Under correct protocol behaviour
the mark should essentially always be ✓.

It isn't. On a **voided** payment — the single most common faulted outcome, and the exact one the feature's own
manual-test recipe exercises ("make this entity refuse to promise → Proceed") — the mark reads **✗** whenever
the chosen route has *any* member two or more hops from the fault. That is: a completely correct,
containment-respecting void is reported to the user as a *containment failure*. The feature inverts its own
message on the common case.

## Why it happens

`appendHarmByHop` in `live/controls.ts` computes, unconditionally:

```
const stranded = Math.max(0, lift.cooperatingMembers - lift.cooperatingCommitted)
```

and `harmByHop` (in `core/outcome-detail.ts`) then marks `contained = stranded <= hop0 + hop1`.

The flaw is the meaning of `cooperatingCommitted`. It counts route members whose settled outcome is `commit`
(`consensus-harness.ts` `countCommitted`). **A lift is atomic: in a `void`, *no* member commits**, so
`cooperatingCommitted === 0` and therefore `stranded === cooperatingMembers` — *every* cooperating route
member. The containment check then asks "are all route members within hop ≤ 1 of the fault?", which is false
for any route long enough to have a hop-2+ member, so it flags ✗.

Concretely, for payer → A → B(refuser) → recipient (fault at B):
- hops from B: B=0, A=1, recipient=1, payer=2 → `hop0=1, hop1=2, hop2plus=1`
- the lift voids → `cooperatingCommitted=0`, `cooperatingMembers=4` → `stranded=4`
- `4 <= hop0+hop1 = 3`? **No → ✗**, on a textbook-correct void.

The 3-member minimal void (payer → A(refuser) → recipient) happens to pass (everyone is within hop 1), which is
why the mistake is easy to miss, but any longer route fails.

The root conceptual error: the check conflates **"did not commit"** with **"was harmed."** Containment is about
*ledger integrity / outcome divergence at remote nodes* (principle 5 — see the `lift-containment-principle`
design note), not about completion count. In a clean void **nobody** is harmed — every hold is released and no
ledger moves — yet `stranded` counts all of them. "Harm" in the containment sense only arises from a **torn**
outcome (some members commit while others void, which can only happen if the protocol is broken), and even then
the harmed members are the ones whose state *diverges* from the lift's overall outcome, not simply the ones that
didn't commit.

The implementer's doc comment on `HarmByHop.contained` asserts "under correct behaviour this is always PASS" —
that claim is false for voids, and the module's own unit test hides it: the test case labelled *"PASSES
trivially when nothing is stranded (a clean commit / clean void)"* passes `stranded` **omitted (= 0)**, but the
live caller never produces `0` for a void — it produces `cooperatingMembers`. The pure helper is correct for the
inputs it is given; the caller feeds it the wrong input for void/pending, and the test never exercises the
caller's actual computation.

## What correct behaviour looks like

Decide and implement a harm/containment measure that is right for **every** outcome, not just `commit`:

- **`commit`**: `stranded = cooperatingMembers − cooperatingCommitted` is meaningful — under atomicity a correct
  commit has all members committed (`stranded = 0 → ✓`); a non-zero shortfall is a genuine torn-commit anomaly
  worth the ✗ alarm. This case is already fine.
- **`void`**: a correct void releases every hold → **no harm → ✓**. The completion shortfall is *not* a harm
  signal here. The simplest honest fix is to treat `stranded` as `0` for a non-commit outcome (the
  `HarmByHop.contained` doc *already claims* "a clean void with holds released ⇒ 0" — the caller just doesn't
  honour it). `lift.outcome` is available right there in `ConsensusLiftMetrics`, so gating is a local change.
- **`pending`**: the dead-voter case leaves credit genuinely held at a cut-off member. Decide whether that
  counts as "harm" for this panel; if so, note that the held member is by construction within hop ≤ 1 of the
  fault (the cut link), so containment should still read ✓ — confirm that holds, or scope the pending case out
  explicitly rather than letting the current arithmetic produce an arbitrary verdict.

Whichever way the void/pending semantics land, the hop buckets (0/1/2+) are still useful to show on a void (how
close to the fault the route ran); it's only the shortfall and the pass/fail that are mis-modelled.

## Scope of the change

- `appendHarmByHop` (`live/controls.ts`): compute `stranded`/containment per `lift.outcome`, not
  unconditionally.
- `harmByHop` + `HarmByHop.contained` doc (`core/outcome-detail.ts`): make the contract match reality
  (either `harmByHop` takes the outcome and decides, or the caller pre-computes `stranded` correctly and the
  doc's "always PASS under correct behaviour" caveat is corrected to state the void/pending handling).
- `core/outcome-detail.test.ts`: add a test that reproduces a **voided long route** end-to-end through whatever
  the corrected contract is (so the false-✗ can never regress), and fix the mislabelled "clean void" case so it
  reflects the input the caller actually produces.
- `docs/ux.md` § Step 5 and `docs/design.md` § Browser-side outcome checks: both currently restate the flawed
  "any un-completed member must lie within hop ≤ 1" premise as if correct — reconcile them with the fixed
  semantics.

## Note

This path is browser-only (build + manual gated, not jest), which is why the implement run's green suite did not
catch it; add the regression at the pure-`core/` tier where it is testable.
