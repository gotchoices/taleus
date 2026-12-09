description: Explore lifts that the participants settle among themselves, with referees (if any) acting as timekeepers who say when time ran out rather than as voters who choose the outcome, plus an optional closing step that makes a cancelled lift permanently closed.
prereq: tallynet-formal-trusted-referees, tallynet-formal-commit-wins, tallynet-formal-findings-to-code
files: packages/tallynet/formal/, docs/lift-model.md
difficulty: hard
----

## Status

Ideas from the developer, 2026-12-07. Exploratory: candidate models to compare with the voting design, none chosen. Take
up after the 13.487 "commit wins" results, because each model depends on which outcome is final. Statements below marked
*expected* are reasoning, not model results.

## Model A: referees keep time, they do not vote

The participants' own signatures settle the lift. The referee answers one question: was the lift complete in time? It
has no discretion over the outcome. Variants to compare:

- **A1. Stamp or expire.** The referee signs either "complete set seen before the deadline" or "expired". A commit needs
  every participant's signature plus the stamp. *Expected:* logically the same as today's single voter, since a commit
  already needs every promise. What changes is the role: its answer is mechanical, so it is easier to audit and to
  hold liable. It is still needed on every lift, and it can still sign both ways.
- **A2. Expire only.** A complete set of participant signatures commits by itself. The referee acts only if the circle
  stalls, by signing "expired". *Expected:* the normal case needs no referee. The hard case is a completed set
  revealed after an expiry was signed. One must take precedence:
  - if the completed set wins, the last signer can hold it back and choose when to reveal it;
  - if the expiry wins, no commit is safe to act on until an expiry can be ruled out.
- **A3. Public clock.** The referee publishes signed time marks, unrelated to any lift, and signatures include the latest
  mark. *Expected:* this proves a signature was made after a mark, never before one, so it cannot enforce a deadline
  alone.

Several timekeepers: check whether the 13.41 bounds apply unchanged with "stamp" and "expired" in place of `C` and `NC`.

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

## Compare

For each model, beside today's voting rule, one trusted referee, and commit-wins:

- can honest parties split, and permanently?
- what can get stuck, and who can cause it?
- which outcome can reverse, and can a cheater time it?
- who must be online in the normal case, and who must be trusted for what?
- when a party cheats or disappears, who bears the loss, and is there signed proof?

Same ground rules as the 13.x tickets: test and report, do not decide, no edits to `docs/lift-model.md` or tallynet code.

## Done when

One comparison table in `packages/tallynet/formal/findings/` (a new topic file, indexed from the README), with each cell citing a run or an argument, for the developer to
choose which models (if any) become options a lift proposal can name.
