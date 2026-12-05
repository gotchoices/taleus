description: A design doc still describes lift settlement as trusting one "referee"; now that settlement is decided by a majority vote, the threat list needs rewording to match.
files: docs/tally-lifecycle.md, docs/architecture.md
difficulty: easy
----

`docs/architecture.md` § *Settlement model and the commit seam* has been brought up to date: both the
Taleus agent and the tally schema now settle a lift on a recomputed **voter majority**, not on a single
referee signature (the `RefereeSignature` column is gone; `RefereeKey` is an inert anchor).

`docs/tally-lifecycle.md` was **not** updated and still frames two entries in terms of a single referee:

- **A1 (liveness)** around line 90: "A permanently-silent **referee** freezes that capacity forever and
  blocks reaching `Closed`." Under the voter model the frozen-capacity case is an unreachable/silent
  **voter set** (no majority can form), not one referee. The underlying liveness gap is real and still
  tracked by `feat-lift-timeout-release`; only the wording is stale.
- **B1 (byzantine)** around line 100: "malicious **single referee** half-commits (v1): signs commit to
  some edges, void to others → a non-atomic lift." With a voter majority at both layers a lone equivocator
  is outvoted, so the "single point of trust" framing no longer holds as written. The residual risk is now
  a **malicious voter majority** (or cross-delivery equivocation, which is detected and refused) — a
  different, narrower threat that should be restated, not deleted.

This is a wording/framing reconciliation, not a code change. Keep it a deliberate edit (the entries carry
threat-model nuance — what the two-party contract backstop does and does not reach — that a mechanical
find-replace would get wrong). Re-read the voter-settlement description in `docs/architecture.md` first so
the two docs agree, then reword A1 and B1 (and scan the rest of the file for other "referee"-as-arbiter
language). The `feat-lift-timeout-release` / `feat-lift-healing` ticket pointers stay valid.
