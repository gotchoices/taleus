description: When the direct link to a lift's evidence is dark (a dropped edge), a stranded participant currently waits until a voter deadline-voids the lift. Decide whether it should instead reach the settled record (or the voters) over an alternate path so the lift commits; build it if so.
prereq:
files: packages/tallynet/src/consensus/, packages/tallynet/docs/design.md, packages/tallysim/docs/design.md
difficulty: medium
----

## Context

The old `tallynet-propagation-timeouts` ticket was split into deadline votes (6.1), stalled recovery (6.2),
void on incomplete promises (6.5) and the simulator timeout scenarios (6.3x). One piece was left over,
cited in tallysim design.md: **self-re-routing around a dark edge**. On a dropped-target route the lift
deadline-voids ("the push was lost and the voter gave up at its deadline") when it could have committed.

## First question

Does 6.2's recovery loop (re-push/pull to voters and contact points, with backoff) already cover this?
A stranded node that can reach any voter or contact point by any path can already pull the record. If
the remaining void happens only because the *promise* push never reached a voter before its deadline, then
the real question is whether the originator (or the promisers) should retry the push over other known
paths before the deadline. Measure first with the tallysim dropped-edge scenario (design.md, timeout
scenarios), then decide.

## Done when

Either a short design.md note records why no re-routing is needed (and tallysim design.md stops calling it
deferred), or re-routing is designed, built, and the dropped-edge scenario shows lifts committing instead of
voiding.
