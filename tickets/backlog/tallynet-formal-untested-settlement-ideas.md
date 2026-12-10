description: Model the settlement ideas not yet examined — participants signing in sequence around the circle, an optional "closed" step that makes an outcome final by agreement, and secession of an innocent arc — and compare them with the leading candidate.
prereq: tallynet-formal-leading-mix
files: packages/tallynet/formal/, packages/tallynet/formal/findings/
difficulty: hard
----

## Status

Ideas from the developer (2026-12-07), not yet modelled. Model A of the original list (referees keep time, they do
not vote) was covered by 13.4891 (payee + timekeeper) and the local-lift studies 13.4896–13.4897; see
[`formal/findings/summary.md`](../../packages/tallynet/formal/findings/summary.md). Secession comes from the first
formal-model plan's phase 2. Statements marked *expected* are reasoning, not results.

Write each idea in the rule-set language first ([`lift-rules.md`](../../packages/tallynet/docs/lift-rules.md),
order-free: facts form a set, absence only by agreed timeout), then model it. Model C and secession are both
**agreements that make something final**, which is the open finality question in `lift-rules.md`.

## Model B: participants sign in sequence around the circle

Each participant signs over the signatures before it, so its vote has one slot. Every participant must sign.

- *Expected:* signing two versions of a slot is still possible, but an honest successor extends only one, so one
  honest participant prevents two conflicting complete chains. The protection comes from requiring everyone; the
  sequence adds a record of where the chain stopped.
- *Expected weakness:* the last signer can finish the commit and withhold it, or never sign. Compare signing orders and
  who should go last (the originator, the payer, the party with most to lose).
- Questions: does B work with no referee if parties accept waiting indefinitely? Does B plus A2 give a referee-free normal
  case with a bounded wait? How does a linear lift close the loop?

## Model C: an optional closing step

After a void, every participant may sign "I accept this as closed". A full set makes the void permanent, even under the
commit-wins rule.

- *Expected:* refusing to sign leaves the void provisional, no worse than before. A party that has not signed can rely on
  a commit. One that has signed is in doubt until it sees the full set.
- Questions: how long can that doubt last, can a bad actor cause it cheaply, and is it better than plain commit-wins?

## Secession

From the original formal-model plan (phase 2), with the repair actions from `feat-lift-timeout-release`: a contiguous innocent arc whose members (including its
end nodes) unanimously agree to secede, then either void their internal edges by mutual supersession or
complete via an abstract linear completion path from winner to loser. Check:

- atomicity still holds for every edge the deadbeats can still affect;
- if the original lift later commits, exactly the arc's two end nodes hold a one-sided imbalance, equal and
  opposite, owed between them (their obligation to complete the healing lift);
- no remote party (not a deadbeat, not a deadbeat's direct partner) is left worse off.

## Compare

Beside the leading candidate (payee decides + the release as written + recovery), for each idea:

- can honest parties split, and permanently?
- what can get stuck, and who can cause it?
- which outcome can reverse, can a cheater time it, and when is a value final?
- who must be online in the normal case, and who must be trusted for what?
- when a party cheats or disappears, who bears the loss, and is there signed proof?

Same ground rules as the 13.x tickets: test and report, do not decide. Respect the developer-owned files listed in
`AGENTS.md`.

## Done when

A new topic file in `packages/tallynet/formal/findings/` (indexed from the README, rows in `runs.md`) answering
the comparison for each idea, each cell citing a run or an argument.
