description: One of the formal lift-settlement proofs was only run partway because finishing it takes most of a day; run it to completion so the "the fix always settles consistently" claim is fully proven, not just strongly evidenced.
prereq: tallynet-formal-corrected-rule
files: packages/tallynet/formal/CorrectedHonestRefuse.tla, packages/tallynet/formal/CorrectedHonestRefuse.cfg, packages/tallynet/formal/README.md
difficulty: easy
----

## Why this exists

Ticket `tallynet-formal-corrected-rule` (13.21) added four model-checking configs for the
corrected lift-settlement rule. Three completed as required. The fourth —
`CorrectedHonestRefuse` (corrected rule **with** honest refusal enabled) — was declared a
**must-pass, exhaustive** config by the ticket, but only a **bounded** run was done: 424 M
distinct states, the complete breadth-first frontier through depth ≤ 20 and into depth 21,
with no violation. The exhaustive finish was deferred because it is a 6–10 hour batch job,
which is too long to run inside an agent turn (the ticket runner kills a command idle for
10 minutes).

A bounded clean run is strong evidence but not a proof: a violation could in principle live
deeper than the explored frontier. Every violation the *current* (unfixed) rule shows on this
same topology is shallow (depth ≤ 14), and this run cleared well past that, so the risk is low
— but the config is labelled "must pass, exhaustive", and nothing in the ticket pipeline
currently tracks finishing it. Ticket 13.22 (`tallynet-formal-corrected-config-sweep`) depends
on 13.21 and treats this config as established, but does **not** itself re-run it to
exhaustion.

## What to do

Run `CorrectedHonestRefuse` to exhaustion, out-of-band (human or CI — not an agent turn), and
record the final result (distinct/total states, depth, wall time, any violation) in
`packages/tallynet/formal/README.md` § Findings, replacing the "bounded; exhaustive run
deferred" caveat with the exhaustive outcome.

The README § Findings entry for `CorrectedHonestRefuse` already has the exact resume command
and a fresh-run recipe. Key operational note from 13.21: use a **local-disk** `-metadir` and
`-fpmem 0.5` — TLC's disk-backed structures run ~10× slower on an NFS home directory, which is
the difference between hours and days.

## Done when

- `CorrectedHonestRefuse` has a recorded exhaustive (or explicitly-justified-bounded-is-enough)
  verdict in the README, and the "deferred" language is gone.
- Ideally finished before, or alongside, 13.22's breadth sweep leans on the config.
