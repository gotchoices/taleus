description: Several formal lift-settlement proofs were only run partway because finishing each takes most of a day; run them to completion so the "the fix always settles consistently" claim is fully proven, not just strongly evidenced.
prereq: tallynet-formal-corrected-rule
files: packages/tallynet/formal/CorrectedHonestRefuse.tla, packages/tallynet/formal/CorrectedSoleReferee.tla, packages/tallynet/formal/CorrectedMixedVoters.tla, packages/tallynet/formal/CorrectedThreeReferees.tla, packages/tallynet/formal/CorrectedN4.tla, packages/tallynet/formal/CorrectedCrash.tla, packages/tallynet/formal/CorrectedLoss.tla, packages/tallynet/formal/README.md
difficulty: easy
----

## Why this exists

The formal lift-settlement model (`packages/tallynet/formal/Settlement.tla`) is checked by a
family of companion configs. Several of them are declared **must-pass, exhaustive** but have
only ever been run **bounded** — a breadth-first chunk plus random-trace simulation, both
clean, but neither a full exhaustion — because each exhaustive finish is a multi-hour batch job
(3–10 h), too long to run inside an agent turn (the ticket runner kills a command idle for
10 minutes).

A bounded clean run is strong evidence but not a proof: a violation could in principle live
deeper than the explored frontier. Every violation the *current* (unfixed) rule shows on this
family is shallow (`VoidSafety` at depth 4, `Atomicity` at depth 14 on N=3), and every bounded
run cleared well past that — so the risk is low. But these configs are labelled "exhaustive",
and nothing in the ticket pipeline currently tracks finishing them.

Two tickets left this debt:

- **13.21** (`tallynet-formal-corrected-rule`) deferred `CorrectedHonestRefuse` (corrected rule
  with honest refusal enabled): bounded at 424 M distinct, full BFS frontier through depth ≤ 20
  into depth 21, no violation.
- **13.22** (`tallynet-formal-corrected-config-sweep`) deferred **all six** of its breadth
  configs — `CorrectedSoleReferee` (V=1 referee), `CorrectedMixedVoters` (V=2 mixed),
  `CorrectedThreeReferees` (V=3 referees, with referee symmetry), `CorrectedN4` (four-party
  ring), `CorrectedCrash` (crash fault, deadline live), `CorrectedLoss` (message loss, deadline
  live). Each is strictly larger than 13.21's 184.7 M-state `CorrectedRefusalSplit`, so all were
  reported bounded (≈8.5 min BFS chunk + ~3–4 min simulate per config, no violation). The
  `formal/findings/refusal-rule.md` § *13.22 breadth sweep* records exact per-config numbers and marks every row
  bounded.

## What to do

Run each config to exhaustion, out-of-band (human or CI — not an agent turn), and record the
final result (distinct/total states, depth, wall time, any violation) in
`packages/tallynet/formal/findings/refusal-rule.md` (and `findings/runs.md`), replacing each "bounded" caveat with the
exhaustive outcome. For `CorrectedThreeReferees`, finish the exhaustive **with/without SYMMETRY
same-verdict** comparison the 13.22 finding left deferred.

`findings/refusal-rule.md` already carries per-config fresh-run recipes. Key operational note (from
13.21): use a **local-disk** `-metadir` and `-fpmem 0.5` — TLC's disk-backed structures run
~10× slower on an NFS home directory, which is the difference between hours and days. Example:
`java -XX:+UseParallelGC -Xmx5g -cp ~/bin/tla2tools.jar tlc2.TLC -workers 8 -deadlock
-checkpoint 10 -fpmem 0.5 -metadir /var/tmp/tlc/<config> <Config>.tla`.

These are independent runs; they can be farmed out in parallel on separate boxes. This is not
blocking: the corrected rule's core proof (`CorrectedRefusalSplit`, the ring where the current
rule splits) is exhaustive and landed in 13.21; these runs raise the breadth configs from
strong evidence to proof.

## Done when

- Each of the seven configs has a recorded exhaustive (or explicitly-justified
  bounded-is-enough) verdict in the README, and the "bounded"/"deferred" language is gone.
- The `CorrectedThreeReferees` symmetry-soundness comparison has an exhaustive same-verdict
  result, not just a bounded one.
