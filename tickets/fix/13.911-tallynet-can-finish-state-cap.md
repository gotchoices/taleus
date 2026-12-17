description: On a four-party escalation-ladder lift that is still collecting promises, the status read-out takes over half a second and wrongly tells every member the lift is stuck and needs a person, because its "can the machines still finish this?" search runs out of room and gives up.
architecture: packages/tallynet/docs/integration.md
files: packages/tallynet/src/ruleset/finality.ts, packages/tallynet/src/ruleset/status.ts, packages/tallynet/src/ruleset/finality.test.ts, packages/tallynet/src/reference-host/ladder.test.ts
repro: verified
----
Found by the TallyNet integration dry run (questions 49 and 54, `tallynet-dry-run-src-check`).

## What happens

`canFinishByItself` (`src/ruleset/finality.ts`) is a breadth-first search over fact-set extensions using only
non-human signings, to depth `participants + 3`, capped at `STATE_CAP = 4000` visited states. When the cap is
exceeded it returns `false` ("cannot show it finishes"). `attentionState` (`src/ruleset/status.ts`) turns
`false` + outcome `null` + no own human step into the `stalled` attention reason, and `liftStatus` shows
`canFinish: false`.

Measured with a throwaway probe (escalation ladder, chain payee E ← C ← B ← A, `abandonNeed` a strict majority,
each promised member carrying `promise` + routine `high-key` pledge; `canFinishByItself` instrumented to report
visited states, then the instrumentation removed):

| parties | facts held | result | time | visited states |
|---|---|---|---|---|
| 3 | 2 promised (forming) | true | 96 ms | 441 |
| 3 | all promised | true | 41 ms | 269 |
| 4 | 2 promised (forming) | **false** | 573 ms | 4 001 (cap hit at depth 6) |
| 4 | all promised | true | 244 ms | 1 861 |
| 4 | 2 promised, cap lifted | true | 647 ms | 4 917 |

So at four parties a healthy forming lift reads `stalled` for every member with no own human step — a false
alarm — and every status read pays the full capped search. `liftStatus` calls it once per read, and the
reference host reads status on every hop; that is the ≈ 1 s per call that made `ladder.test.ts` drop to three
parties (its header comment).

## Root cause

One site: the search in `canFinishByItself`. It explores every interleaving of independent machine signings
(set-keyed, but the reachable sets still grow combinatorially with participants), and its overflow answer is
`false`, which for this read-out is not the "safe" answer the `STATE_CAP` comment assumes — it raises an alarm.

## Expected

- A healthy forming or promised lift reads `canFinish: true` and never `stalled`, at any party count the
  catalog supports, in time small enough for a per-hop status read.
- An overflow (if any bound remains) must not read as `stalled`.

## Directions to weigh (fix stage decides)

- **A cheaper sufficient test first** (ladder rung 2 of the filing guide): facts only accumulate, so sign every
  non-human, non-conflicting signable to a fixpoint and test `rests` — if that rests, answer `true` without the
  search; fall back to the search only when it does not.
- **Overflow answer**: return "unknown" to the caller and have `attentionState` not raise `stalled` on unknown.
- **One general test**: for each catalog rule set, a fault-free forming and promised context at 3–5 parties
  reads `canFinishByItself === true` (catches this class for future rule sets).
- Once fixed, `ladder.test.ts` can return to four parties (its header names question 49).
