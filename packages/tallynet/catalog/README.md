# The lift settlement catalog

A browsable list of every lift settlement design the formal model has studied, each with a stable
name, its variants and its standing. The measurements behind the entries live in
[`../formal/findings/`](../formal/findings/); this catalog gathers them into one place so a design can
be found, named and compared without re-reading the studies.

## Report, do not decide

The catalog **records** each design's measured profile and its status. It never picks a winner. A
design's status is the developer's call (recorded in the entry); the profiles are copied faithfully
from the findings and are never strengthened. "This design is safer" is not a sentence the catalog
writes — it reports what was measured and leaves the choice to the reader. (This mirrors the formal
model's own rule; see [`../formal/findings/summary.md`](../formal/findings/summary.md).)

## What a "settlement design" is

A lift is a loop of IOUs that either all commit together or all cancel together. A **settlement
design** is the rule that decides which — who votes, what outranks what, and how a lift that has gone
quiet ends. Each design is written as a **rule set**: a small machine-readable document whose content
hash (its CID) is its only name. The rule-set language is defined in
[`../docs/lift-rules.md`](../docs/lift-rules.md); its term-by-term normative reference (keys, conditions,
encodings) is [`../docs/rule-language.md`](../docs/rule-language.md).

## The three statuses

- **shortlist** — a design under first consideration as something to ship.
- **explored** — measured, but parked; the entry says why (e.g. it needs several voters, which one
  liar can split).
- **unexplored** — an idea not yet modelled; the entry says what studying it would take.

## Short names

Each row shows a **short name** like `tr0:psad-kbea` — a display-only handle, the lift-rule analogue
of a git short hash. The prefix (`tr0`) comes from the rule-set language version — `0` is the unreleased **draft**, so every
CID and short name here may change until the language is released as `tallynet.rules/1` (`../docs/lift-rules.md`
§ Encoding and CID); the tail is the last 40
bits of the rule set's content hash. It is short enough to say out loud and unique enough across a
catalog of thousands, but it is **display only**: with enough compute an attacker could craft a
different rule set with the same short name, so it is meaningful **only inside a catalog you already
trust**. Everything the protocol actually trusts — the lift record, a node's acceptance policy, the
tally schema — uses the full CID, never the short name. The mechanism is in
[`../src/ruleset/short-name.ts`](../src/ruleset/short-name.ts). An entry shows a short name and CID
only when its design has been **pinned as a fixture** (a rule set expressible in today's
language, hashed to a stable name). Every other entry shows `—`, for one of two reasons the entry body
spells out: a design the draft language **cannot yet express** needs language terms that do not exist yet (it lists them), or a
**expressible** design simply has no standalone fixture pinned — a family overview, or a rule studied
only as part of a larger mix. So a `—` is not by itself a claim that the design needs new language.

## The designs

The table below is **generated** from the entries' front matter by `yarn catalog:index` — do not edit
it by hand. Everything outside the two markers is hand-written and preserved on regeneration. Follow a
row's name link for the full entry: its description, the base it builds on, its measured profile, its
known flaws and its open questions.

<!-- catalog-index:start -->

| Short name | Name | Status | Profile |
| --- | --- | --- | --- |
| tr0:erq9-m8ze | [Escalation ladder](escalation-ladder.md) | shortlist | short? No at any rest for anyone who did not sign a void; the one short is the secession boundary — the two partners of a bilaterally voided tally, ±1 and opposite, both signers of that void · locks one unit per unsealed tally at its giver until a rung fires; forever if the dark-or-refusing count exceeds N − VoidNeed, or until someone acts · person attention, not permission: any one participant convenes, then any strict majority of live participants decides; a court only for a tally whose own partner is dark or refusing · flaw a stolen high key can block the victim's own seal forever and, via a forged bilateral-void half, impose the one-unit short on the theft victim (argued; witness kept out-of-band) |
| tr0:crvd-cn8y | [Payee decides](payee-decides.md) | shortlist | short? No; a cheating payee forfeits its own payment · locks everything, if the payee goes silent · person no step in the protocol; a silent payee leaves only an off-protocol remedy (a court) · flaw a silent payee stalls everyone |
| tr0:9a42-852b | [Repairable release](repairable-release.md) | shortlist | short? No: a commit proof re-asserts a released tally, so nobody is left short · locks a released tally is never strictly final · person no · flaw a one-unit overlift on the giver who re-lent the freed credit |
| tr0:w7et-9vmm | [ChipNet (today)](chipnet-today.md) | explored | short? Yes, for good: one double-promising participant, one lying referee, or honest referees split by an even voter count (counterexamples) · locks a silent participant or referee locks everyone · person no · flaw one lying voter splits two honest parties for good, and an even voter count lets honest voters split with nobody lying |
| tr0:rm7e-j3qr | [Closed step](closed-step.md) | explored | short? No value layer modelled; adds a permanent honest split if an agreed closure is ranked above a later fraud proof · locks the void's finality — until every participant has signed 'closed' · person no · flaw any one participant keeps the void open forever by not signing (closure needs everyone online); and if closure outranks a double-signature proof, honest parties can split for good |
| tr0:d5qa-2spd | [Commit wins](commit-wins.md) | explored | short? Only parties the commit proof cannot reach; everyone the proof reaches heals to commit (complete on a 2-party kernel) · locks the same as corrected majority — ties, silent voters, honest stalemates · person no · flaw a cheater can time a late flip: a lift treated as cancelled turns committed when a withheld commit proof is revealed |
| tr0:vpc7-t0qj | [Corrected majority](corrected-majority.md) | explored | short? Not from a double-promising participant (complete, 3 parties); yes from one vote-equivocating voter at a strict majority — harder counts stop the split but can stall · locks ties, silent voters, and honest deadline stalemates · person no · flaw one vote-equivocating voter splits a strict majority for good; hardening the counts to tolerate it admits an honest full-turnout stalemate |
| tr0:m721-x9pd | [Human stall](human-stall.md) | explored | short? No at any decided outcome · locks one unit per stalled tally, until healed or a person acts, possibly forever · person a dark payee; a dark or refusing partner · flaw the refusal lock — a partner that won't co-sign leaves no stall, so no override is allowed |
| tr0:49f5-3p9s | [Leading mix (final release)](leading-mix-final.md) | explored | short? No under the duties and a delivery bound (complete at 3 honest, bounded otherwise); a late commit shorts a released relay, for good · locks a silent payee stalls everyone; a dark relay strands parties toward the payer beyond it · person no · flaw a commit later than a relay's deadline shorts that relay permanently under the final ranking |
| — | [Local lift](local-lift.md) | explored | short? the payee (its payment), or a party behind a dark one; free release (L0) can short a remote party · locks a loss can park behind a dark party until the outcome arrives · person no · flaw free release (L0) breaks containment; seeking the release first, or timely schedules, restore it |
| tr0:391b-6sgw | [Local lift, carried release (L1)](local-lift-l1.md) | explored | short? Only the payee (its payment), or a party behind a dark one (bounded) · locks a loss parked behind a dark party · person no · flaw a false release can run the loss all the way to the payee |
| tr0:kzag-a0nv | [Local lift, confirm as information (L2b)](local-lift-l2b.md) | explored | short? As L1; the confirmation carries no weight in the outcome · locks a carried unwind runs to the payee even after it has shipped · person no · flaw the release still wins, so a late unwind can strand a payee that already shipped |
| tr0:ndk4-jd5z | [Local lift, free release (L0)](local-lift-l0.md) | explored | short? Yes under free release: a party two seats from a silence can end short, even all-honest (C5) · locks a tally with a silent receiver never releases; the loss can strand a remote party · person no · flaw free release breaks containment (C5) even when everyone is honest |
| tr0:taeb-rqgv | [Local lift, payer confirmation (L2a)](local-lift-l2a.md) | explored | short? As L1, but the payee is made whole wherever the confirmation reaches · locks a lost confirmation: the payee never ships · person no · flaw can time a one-unit overlift; a lost confirmation strands the payee's goods |
| — | [Local lift, release as written](release-as-written.md) | explored | short? No if all four duties are kept and messages arrive within a known bound; otherwise yes, at any spacing · locks a giver to a dark party, until the outcome arrives; between two dark parties, locked · person no · flaw an honest party ends short if a duty is skipped or a message runs late, at any spacing |
| tr0:r0zf-tbeb | [Local lift, seek-first release (L0+SF)](local-lift-l0-seek-first.md) | explored | short? No once the release is sought toward the payee first and schedules are timely (containment restored) · locks a tally with a silent receiver still never releases · person no · flaw a silent receiver still blocks the two-party release; safety needs timely schedules |
| tr0:bvep-kbw0 | [Partition unwind](partition-unwind.md) | explored | short? At 3 parties no — a failed sale, every giver made whole (complete); at 4+ the payer pays for a failed sale, paid −1 while its neighbour keeps +1 · locks until the reversal wave finishes; a lost confirmation strands the payee's goods · person the 4+ failed sale (out-of-band refund); the 4+ ship loss; a lost confirmation · flaw at 4+ a mid-route release leaves the payer paying for a dead sale, and the payer's confirmation is not a safe ship signal |
| tr0:3v29-ary1 | [Payee + timekeeper referee](payee-timekeeper-referee.md) | explored | short? Only the payee, by design; a referee + payee coalition could take one unit, closed by the fix · locks less than payee decides: an 'expired' ends a hung lift; a silent referee falls back to payee decides · person no · flaw a referee + payee coalition's frozen-wave theft (found, since fixed) |
| — | [Recovery](recovery.md) | explored | short? No, once the reversals run (bounded; an independent audit is complete at 4–5 parties); the one exception is whoever nominated a cheating referee, who bears its cost · locks the same as commit wins · person no · flaw the proof-strength choice is three different designs, not one knob: equiv-any repairs the most but lets one voter undo a sound lift; equiv-submajority can strand a half-run unwind; void-set leaves plain withheld-vote cheats un-repaired |
| tr0:s33k-2yqy | [Recovery (equiv-any)](recovery-equiv-any.md) | explored | short? No, once the reversals run (bounded; audit complete at 4–5 parties); except whoever nominated a cheating referee · locks the same as commit wins · person no · flaw the sound-undo: a late double vote can reverse a lift whose commit quorum stood on honest votes alone — self-punishing for a participant offender, honest-nominator-punishing for a referee |
| tr0:1h91-k0gv | [Recovery (equiv-submajority)](recovery-equiv-submajority.md) | explored | short? Blocks the sound-undo exactly (closed-form), but a stranded half-run unwind can leave reversals half-applied · locks a half-run unwind — some tallies reversed, others not, nobody holding the licence — a stall shape the other variants do not have · person no · flaw view-local and non-monotone: a late honest commit vote can retract everyone's licence mid-wave and strand the unwind (the audit's pivotal4 failure is this shape) |
| tr0:myp9-5xdh | [Recovery (void-set)](recovery-void-set.md) | explored | short? As the family where the licence fires; but plain withheld-vote cheats go un-repaired · locks the same as commit wins, plus every short a never-forming void quorum leaves un-repaired · person no · flaw the weakest repair: with no deciding void count the licence never fires, so withheld-vote cheats — where no honest void quorum ever forms — stay un-repaired |
| tr0:t5ac-8jh3 | [Seal with release](seal-with-release.md) | explored | short? No under the seal alone, at any rest; but with the release left active below it, the deadline releaser is short one unit even under a complete seal · locks one unit per route tally at its giver until the seal completes; forever if any participant never seals · person no in-protocol cure for a never-sealing participant — the gap the escalation ladder is built to fill · flaw under a complete seal the releaser can still end short: the seal makes the payee's ship signal safe, not the releaser |
| tr0:ba8t-e8vn | [Secession](secession.md) | explored | short? Only the stuck party's two direct partners carry the boundary imbalance, ±1 and opposite, owed between them (bounded, N=5); no remote party is ever worse off · locks the seceded arc's internal tallies move no value; a secession any one member blocks is simply not taken — no worse than before · person no — the arc acts for itself; but nothing bars seceding from a merely-slow lift · flaw 'stuck past my limit' is each signer's own clock, so a whim secession (leaving a lift that was only slow) costs the same ±1 and no validator can tell stuck from slow |
| tr0:vkn8-xx8f | [Sequential signing](sequential-signing.md) | explored | short? No value layer modelled; two conflicting chains never form with an honest last signer (complete at 3), but are always available to a lying last signer · locks any unsigned slot hangs the lift forever, unless a timeout is added — and the timeout then splits honest parties or lets the withholder time a flip · person no · flaw the last signer can mint two conflicting commits or stall the lift forever — it has no successor to filter it, and with no timeout any silent slot hangs the lift |
| tr0:wr4q-8jq4 | [Silence](silence.md) | explored | short? One silence heals; two silences can short the honest party between them, for good · locks a timed-out lift is never known to be finished · person no · flaw two silences short the party between them permanently; credit can overlift by one unit unless capped |
| — | [Trusted referees](trusted-referees.md) | explored | short? One honest referee never splits anyone (safe) and keeps the lift live even when a participant goes silent; byzantine, it splits everyone — a single point of trust. Two referees are only as safe as the rule binding them · locks a referee silent before voting stalls everyone; two referees under unanimity can hang on an honest 1–1 race · person no · flaw one referee is a single point of trust (silent it stalls all, byzantine it splits all); a second referee buys no safety and can cost it — the two-referee rules split or stall |
| tr0:9mp1-x8f2 | [Void wins](void-wins.md) | explored | short? The mirror of commit wins: only parties the void proof cannot reach; everyone reached heals to void (complete on a 2-party kernel) · locks the same as corrected majority · person no · flaw a duality check only, never proposed — a later void proof reverses a commit, the dual of commit wins' late flip |
| — | [Cheater co-signed stall](cheater-cosign-stall.md) | unexplored | short? not modelled · locks not modelled · person not modelled · flaw not modelled — a routine-key cheat co-signing a stall to freeze a tally it is losing |
| — | [Cross-lift heal](cross-lift-heal.md) | unexplored | short? not modelled · locks not modelled · person not modelled · flaw not modelled — the healing lift's own stalling, splitting or finding no route is the unmeasured risk |
| — | [Half-stall override](half-stall-override.md) | unexplored | short? not modelled · locks not modelled · person not modelled · flaw not modelled — candidate cure for the human stall's refusal lock |
| tr0:kv1p-ccf5 | [Payer-signed release request](payer-release-request.md) | unexplored | short? not modelled · locks not modelled · person not modelled · flaw not modelled (argued): gating every release on the payer's signature means a silent payer leaves every relay locked past its deadline, with nothing attributable (the stall returns) |
| — | [Stall and ladder under kept duties](stall-ladder-kept-duties.md) | unexplored | short? not modelled · locks not modelled · person not modelled · flaw not modelled — the timely case: whether the human rungs are ever needed when everyone keeps their duties |
| tr0:djbr-cs9n | [Two-signed reversal](two-signed-reversal.md) | unexplored | short? not modelled · locks not modelled · person not modelled · flaw not modelled (argued): both endpoints co-signing each reversal makes it liveness-hostage to a partner — a dark or refusing partner leaves the other short with no cure |
| tr0:m84d-r7km | [Two-way unwind](two-way-unwind.md) | unexplored | short? not modelled · locks not modelled · person not modelled · flaw not modelled — the cost to measure is the payer side losing finality at the release |

<!-- catalog-index:end -->
