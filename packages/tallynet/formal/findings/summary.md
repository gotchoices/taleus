# The settlement model, read for the developer: what held, what broke, what was only sampled

**Start here.** This one report gathers everything the TLA+ settlement model found, for a developer who
has **not** run the model checker (TLC). The topic files beside this one are written for someone who
ran each study; they are dense, per-run, and — by their own Caveats — carry a handful of overclaims and a few
statement-ids cited in the wrong sense. This report reconciles them, states each result at its true strength,
and says what each implies for `docs/lift-model.md` and for the settlement code. **It reports; it does not
decide** (the model's ground rule: test and report, do not decide).

Sections: [Where we stand](#where-we-stand-2026-12-11) · [ChipNet: what the model found](#chipnet-what-the-model-found-in-its-settlement-rule) (stands alone) ·
[What to decide first](#what-to-decide-first) · [The candidate designs side by side](#the-candidate-designs-side-by-side) ·
[Per-statement findings](#per-statement-findings).

## Where we stand (2026-12-11)

**In one paragraph.** Every design that lets several voters decide on a single vote can be split by one lying
voter, so the field is the **single-decider family**: the payee alone votes, and a cheating payee hurts only itself. What remains
is how a lift that has gone quiet ends, and each answer is a separate rule set with a measured price. Nothing
here is decided; the four below are ready to try side by side, simplest first. All are safe when every party
keeps its duties and messages arrive within a known bound; they differ in who pays when a message is late.
(Voting in numbered ballots survives one liar of four — `BallotLiar`, complete — and a payee gated by the panel's
certificates keeps honest parties whole within that budget, `GatedWithinBudget`; it is research, not a candidate:
[ballot-voting-recommendation.md](ballot-voting-recommendation.md).)

**The candidates.** Common base: the payee decides; a party whose give is committed answers with the commit;
the payee's own tally settles only by its vote; a double signature licenses recovery; every chit carries its
proof. ([leading-mix.md](leading-mix.md), [partition-unwind.md](partition-unwind.md),
[human-stall.md](human-stall.md).)

| # | Rule set | When a commit arrives late | What stays locked | Needs a person | Known flaw |
|---|---|---|---|---|---|
| 1 | **Final release**: seek toward the payee, release at a per-tally deadline; the release stands | the relay that released is one unit short, permanently | nothing: each party's credit returns at its deadline | the short relay (no in-protocol cure) | an honest relay can lose a unit with no one to blame |
| 2 | **Repairable release**: as 1, but a commit proof re-asserts a released tally | nobody short | a released tally is never strictly final | a crashed receiver that cannot re-assert | a one-unit overlift on the giver who re-lent |
| 3 | **Partition unwind**: as 1, plus a reversal wave toward the payee; ship on the payer's confirmation | 3 parties: a failed sale, nobody short (complete). 4+: the payer pays for a failed sale (−1, its neighbour +1) | until the wave finishes | the 4+ failed sale; a lost confirmation | the 4+ mid-route hole; the confirmation is not a safe ship signal at 4+ |
| 4 | **Human stall**: at the deadline both partners sign a stall; a late commit or the payee's vote heals it; otherwise a person overrides with a higher-security key (payer + payee jointly) | nobody short at any decided outcome | one unit per stalled tally, until healed or a person acts, possibly forever | a dark payee; a dark or refusing partner | the refusal lock: a partner that won't co-sign leaves no stall, so no override is allowed |

Add-ons any of them can carry: the carried release (L1), the payer's confirmation (L2a), secession (an arc leaves
a stuck lift; harm stays with the stuck party's two partners; a whim secession costs the same ±1 and no
validator can tell stuck from slow). Ruled out: ChipNet's rule, corrected majority, commit-wins and recovery as
multi-voter designs, sequential signing (the last signer can double-commit or stall), the optional "closed" step
(any one party keeps a void open forever).

**Strength of the evidence.** Complete searches exist only at 3 parties; everything at 4–5 is bounded search
plus simulation. Left out entirely: real clock skew, outages that end, later defaults, goods, many concurrent
lifts, fees and discovery. No one has checked that the code matches any of these.

**Measured and unmeasured.**
- *Agreed finality vs a later fraud proof* — measured both ways for the "closed" step, secession and the human
  override: below the proof, fraud stays recoverable but the agreement finalises nothing a cheater cares about;
  above it, a proven double signer escapes (and for "closed", honest parties can split for good). It is one
  question across all three.
- *Who may override a stall* — measured: any one party makes one stolen key decide the whole lift and leaves a
  conflict's winner unreadable from the record; payer + payee jointly makes a lone stolen key powerless and a
  conflict self-proving, but an honest disagreement bricks the override (only self-heal can then end it).
- *Unmeasured:* the stall under kept duties; a cheater co-signing a stall; a half-stall that arms the override
  (the refusal lock's cure); a reversal wave toward the payer as well (the 4+ hole's cure) and a ship signal
  that proves every tally committed.
- In every design, silence cannot be told apart from an outage (C9).

---

## ChipNet: what the model found in its settlement rule

*Written for ChipNet's author. It stands alone, and each item names the run behind it so you can check or rebut it.*

The model is a TLA+ description of the **settlement phase only**: promises, votes and who settles what. It leaves
out discovery, amounts and cryptography. Its `current` rule is ChipNet's `getRecordState` as of commit `29fbc24`
(`src/transaction/participant.ts:215-277`), plus ChipNet's "first release wins" lock (`setIsReleased`). TallyNet's port
still voids on any refusal first; it has since fixed the even-count threshold and added timeout votes.

A **split** below means two honest parties settle the same lift opposite ways, so the tally between them has
two answers. A failure the model reports is a real sequence of steps, shown in full. A pass is weaker: it means
none was found within the search's limits.

**1. One participant can split a lift; no referee has to lie.**
- *Code:* any `noPromise` returns `rejected` before commit votes are counted (`participant.ts:227-231`).
- *Steps,* on a ring A–B–C with referees A, B, C:
  1. A and B promise. C then signs a promise and sends it on toward A, and signs a `noPromise` and sends it
     back toward B.
  2. A now holds every promise and votes commit; C votes commit too. That is 2 of 3, so A releases as committed.
  3. B holds C's `noPromise`, so it rejects and rolls back. A and B disagree on their shared tally.
- *Why B never learns:* when A's record later reaches B, `mergeSignatures` throws on C's changed signature
  (`:320-331`). B logs the record as invalid (`logInvalid`, `:65-68`) and keeps its own result; the conflicting
  signature is never merged or forwarded, so nobody else learns of it from B.
- *Run:* `SettlementRefusalSplit`, counterexample at depth 14. In the recorded trace B receives both of C's
  signatures; the model keeps both, where ChipNet's code would refuse the second. The steps above are the ChipNet
  form of the same mechanism.
- *Your docs* discuss lying *referees* only.
- *What fixed it in the model:* treat a refusal as grounds for referees to vote void, and settle only on a vote
  majority. A complete search on the same ring found no split (`CorrectedRefusalSplit`, 184.7 M states).

**2. With an even number of referees, honest referees can split a lift with nobody lying.**
- *Code:* `isConsensus(n, total)` is `n >= ceil(total/2)` (`:285-287`). With 2 referees, one vote settles
  either way; with 4, two do.
- *How the referees disagree honestly:* a referee votes `noCommit` if the code has expired when it signs
  (`:151-153`), so one referee signing just before expiry and one just after give opposite votes.
- *Result:* a node holding only the commit vote releases as committed, while a node holding the void vote rolls
  back.
- *Your docs* say "some ratio above 50%" and "pre-existing rules for even-numbered ties"; the code implements
  neither.
- *Runs:* `TwoRefWeakDeadline` (2 referees, one vote each way settles, everyone honest, split found) and
  `CorrectedSubMajority` (2 of 4, split found). Odd counts are unaffected, because `ceil(n/2)` is then a strict
  majority.

**3. One lying referee can split a lift, as your docs say. The model adds three things.**
- *Who gets hurt:* the split is not confined to the liar's neighbours. On a 5-party ring, a party with no tally
  to the liar ended on the wrong side (`ContainN5Equiv`).
- *How exposed a strict majority is:* a voting rule survives `f` lying voters only if
  `commit-votes-needed + void-votes-needed − voters > f`. A strict majority always gives exactly 1, so it
  survives no liar whenever the honest referees are divided, for instance by the expiry race in item 2
  (`voting-rules.md`, bounds checked by enumeration).
- *The repair your docs propose depends on evidence the code throws away.* The docs say the lie "will be
  discovered during Consensus" and handled by correcting or compensating lifts. But a node that receives the
  conflicting vote logs it as invalid and stops (`mergeSignatures` throws); it is never merged or forwarded, so
  it does not reach the partners who would need it to show what happened. In our later recovery study, keeping and forwarding both signatures is what made rule-based repair
  work.

**4. One silent party can lock everyone's resources forever.**
- *Code:* referees may vote only once every participant has promised (`:239-243` refuses commits on an
  un-promised record). Expiry is checked only when a node happens to sign, and nothing casts a vote when time
  runs out (`:40`, a TODO).
- *Result:* a participant that goes offline before promising, or referees that never receive the record, leave
  every party that did promise holding locked resources with no way out.
- *Your docs* cover a dead *majority* of referees and a "pre-promise void" that the stalled node itself would
  have to sign.
- *Run:* `LiveBreakSilent` (a silent voter blocks both outcomes forever; complete search). The
  participant-never-promises case is from reading the code. TallyNet now casts timeout void votes even on an
  incomplete promise set.

**5. Worth knowing, not a bug:** on a payment route (not a ring), if one relay goes silent the payer never learns
the outcome, unless it can reach the payee or a referee directly (`LinearSilent`, complete). ChipNet's push to
members with a physical address covers this when those addresses are published.

**Not examined here:** discovery, encoding and the code-level defects listed in `../../docs/chipnet-review.md`.
To rerun any item: `./bin/tlc <Config>.tla` from `packages/tallynet/formal/`; the trace is printed in full.

---

## What the model is (so the findings read right)

The model works at the level of **signed faces only** — which of four signatures each node holds, and what
each has irrevocably finalised:

- `P` — a **promise** (I will take part in this lift).
- `NP` — a **refusal** (I will not).
- `C` — a **commit vote** (a voter saying the lift may settle).
- `NC` — a **void vote** (a voter saying it must not).

There are **no amounts, no motives, and no cryptography**: a signature is unforgeable *by construction* (no
action can invent a face bearing another node's signer id). One consequence runs through the whole report:
**"who gains / who is hurt" is reasoning, not a measured result, unless a run actually models balances.** Only
the chit-layer modules model balances — `Recovery.tla`, `Silence.tla`, `Local.tla`, and the independent audit
model. Everywhere else, a statement about value is an argument over the signature model, and this report marks
it so.

The settlement rule is a **parameter** (`RefusalRule`), and the spine of this report is the contrast between
its four values:

| Rule | What it is | In the code? |
|---|---|---|
| **current** | Any `NP` on the record voids the lift, **checked before the votes** (`participant.ts` `getRecordState` :655-659); first finalisation wins and never flips (`releaseOnce` :884). | **Yes — this ships today.** |
| **corrected** | `docs/lift-model.md` R20/R23/R24: a refusal is only *grounds for voters to vote* void; a node settles only on a deciding **count** of votes. Two absolute counts, `CommitNeed` / `VoidNeed`. Symmetric counts `= floor(V/2)+1` reproduce the code's `settlesUnder` 1/2 strict majority (`types.ts:182`) exactly. | The counts generalise what the code expresses; the *reading* is the lift-model's, not the code's. |
| **commitwins** | A candidate trial-settlement rule (plan 13.487): a proven commit stands and re-locks a void-decided node (`Refinalize`). | No — a proposal. |
| **voidwins** | The mirror of commit-wins; used only as a duality check. | No — a check, never proposed. |

Throughout, `V` is the number of voters and `f` the number of voters that **equivocate their vote** (sign both
`C` and `NC` and send them apart). A **split** = two honest parties lock opposite outcomes (one believes the
lift happened, the other that it did not). A **stall/stalemate** = parties hang pending forever. A **flip /
late-flip** = a void-locked node re-locks to commit under commit-wins. These are three *different* failures and
the report keeps them apart.

---

## What to decide first

Priority-ordered. Each item is one observation plus where the evidence sits — framed as a decision **you**
face, not one the report makes.

1. **The shipped rule is unsafe; the lift-model's own corrected rule is not. This is the one place the code
   and `docs/lift-model.md` disagree today, and the model backs the lift-model.** One participant that signs
   both a promise and a refusal and sends them apart makes two honest parties settle the same lift opposite
   ways under the **current** rule — `SettlementRefusalSplit`, a counterexample at depth 14 (bounded search;
   the trace is shallow and reproduced across runs). The **corrected** rule found no such split on the same
   topology in a **complete** search (`CorrectedRefusalSplit`, 184.7 M distinct states, within its stopping
   constraint). *Decision:* adopt the corrected rule in `getRecordState` — settle on a deciding vote count, do
   not void on a bare `NP`. See **Code vs lift-model** and the R20/C8 entries.

2. **"The corrected rule is safe" is conditional — it covers promise double-signing only.** Every corrected
   green runs with vote equivocation switched **off** (`AllowVoteEquiv = FALSE`). A voter that double-signs its
   *vote* splits the corrected rule too (`CorrectedVoteEquiv`, simulation), and the split reaches parties two
   tally-hops away (`ContainN5Equiv`). *Decision:* accept that the corrected rule's safety is "safe against a
   promise double-signer, not against an equivocating voter at strict majority," and decide whether that
   residual is tolerable or needs a harder threshold (item 3).

3. **Should `settlesUnder` / `ConsensusMethod` accept asymmetric or sub-majority vote counts at all?** The
   model shows these rules are well-formed and obey three closed-form bounds, but some of them split and some
   stall. The code's `settlesUnder` (`types.ts:182`) imposes a strict-majority floor, so it **cannot express**
   asymmetric (`CommitNeed ≠ VoidNeed`) or sub-majority counts. There is a genuine tradeoff with no free lunch
   (the voting-rules headline): a rule can have **exclusivity** (no single view holds both outcomes) and **no
   honest stalemate** and **tolerate zero equivocating voters**, *or* buy tolerance for `f ≥ 1` equivocators at
   the cost of a possible honest stalemate — never both. *Decision:* leave `settlesUnder` symmetric
   (the current floor is safe-by-construction but gives even-sized voter sets a possible stall), or widen it to
   reach the asymmetric "sweet spot" at even voter counts. See the R24/C13 entries.

4. **Adopt commit-wins trial-settlement?** It heals a split into a late uniform commit wherever a commit proof
   can travel — exhaustively on a 2-node kernel (`CommitWinsConverge`), argued + probed on larger topologies.
   Cost: a cheater can **time** a late flip — a lift the honest side has long treated as cancelled can turn
   committed, whenever the cheat reveals a withheld `C` (`CommitWinsVoteEquiv`). The monetary damage of that
   timing (capacity re-lent in the meantime) is **reasoning** — the signature model shows the timing power, not
   the loss. *Decision:* whether the heal is worth the timed-flip exposure; if adopted, the recovery layer
   (below) is what bounds the exposure. See the R20/R24/R25/R26 entries and **Code vs lift-model**.

5. **The local-lift release rule, as the developer wrote it, holds only if parties keep four duties and messages
   arrive within a known time.** The rule: a receiver first seeks the same release from its partner toward the payee,
   and signs anyway at its own tally's deadline, with deadlines later toward the payer
   ([local-lift § 13.48972](local-lift.md)). It holds when every party keeps these duties:
   - the payee decides by the expiry;
   - each receiver answers by its deadline;
   - everyone forwards what they hold promptly;
   - everyone applies the outcomes they hold.

   It also needs one tightening: a party whose own give is already committed must answer with the commit, never
   by releasing its receive. With all of that, and deadline spacing longer than the delivery bound (`Step ≥
   Delay + 1`, more when the proof must detour around a dark relay), nobody honest ended short. This covers one
   dark party (`LocalFallbackSilentTimely`) and a late payee, where the loss lands on the payee's direct partner
   (`LocalFallbackLate`). No cheat beat walking away, and the withholder's victim is its direct partner
   (`LocalFallbackByz`).

   **Where this breaks.** If a duty is skipped or a message runs late, an honest party can end short at any
   spacing, including two seats from a silence (C5). So the residual risk is an honest party whose incoming proof
   was delayed past the bound.

   **How strong.** The results are time-cut + simulation on restricted schedules, never complete.

   *Decision:* whether to pursue this path with the duties and the tightening, and what delivery bound and spacing
   to promise. Free release (signing without seeking first) breaks C5 even when everyone is honest
   (`scratch-LocalRemoteShortBSW`).

---

## The candidate designs side by side

One row per settlement design studied. Results for each design come from its topic file. "Bounded" and
"simulation" mean nothing was found within the search's limits, not a proof. Value questions are answered only
in the designs whose models track balances (recovery onward); for the voting rules they are reasoning.

| Design | Can an honest party end short? | Most a cheater gains | Evidence left behind | What can stay stuck | Must be trusted / online |
|---|---|---|---|---|---|
| **ChipNet / today** (any refusal voids; majority settles) | Yes, for good: one double-promising participant, one lying referee, or honest referees split by an even count (counterexamples) | a split, for free | logged locally, never forwarded | a silent participant or referee locks everyone | a referee majority |
| **Corrected majority** (refusal is grounds to vote void; settle on a vote count) | Not from a double-promising participant (complete, 3 parties). Yes from one double-voting voter at strict majority; harder counts (e.g. 4 to commit / 3 to void of 5) stop it but can stall | a split, with one lying voter | both of a liar's votes, if kept | ties, silent voters, honest deadline stalemates | a voter majority |
| **Commit wins** (a proven commit stands; void is provisional) | Only parties the commit proof cannot reach; everyone reached heals to commit (complete on 2 parties) | the *timing* of a late flip: a lift treated as cancelled turns committed | the commit block proves itself | the same as corrected | a voter majority |
| **Recovery** (commit wins, plus reversal back to a proven double voter) | No, once the reversals run (bounded; independent audit complete at 4–5 parties). Exception: whoever nominated a cheating referee bears its cost | no more than walking away (one unit) | the double vote, kept permanently | the same as commit wins | voter majority; chits must carry their proof, and any double vote must count |
| **Payee decides** (payee is the only voter) | No; a cheating payee forfeits its own payment (bounded) | nothing beyond timing | the commit block only; a hung lift leaves no evidence | everything, if the payee goes silent | the payee, online |
| **Payee + timekeeper referee** (referee signs "received" or "expired") | Only the payee, by design. Referee + payee could take one unit from an honest relay; the fix in 13.48954 closed that (bounded) | walking away, with the fix | the referee's dated "received" / "expired" | less: "expired" ends a hung lift; a silent referee falls back to payee decides | the payee and the referee |
| **Silence** (a giver may time out a pending chit; a late commit re-asserts it) | One silence: its partner can be one unit short until it heals (healing witnessed; argued in general). Two silences: the honest party between can be one unit short for good (witness) | not measured beyond overlift: withhold-then-reveal pushes an honest giver one unit past its limit | a timeout proves nothing; only a signed void ends a lift | a timed-out lift is never known to be finished | the voters; credit can be overlent by one unit unless capped |
| **Local lift, carried release (L1)** (payee decides; a timed-out tally is released, and the release passes along) | Only the payee (its payment) or a party behind a dark one (bounded) | walking away; a false release can run the loss to the payee | releases are signed and attributable; a refusal looks like an outage | a loss parked behind a dark party | the payee |
| **L2a** (L1 plus the payer's confirmation, which wins over a release) | As L1, but the payee is made whole wherever the confirmation reaches | walking away; can time a one-unit overlift | the confirmation (not proof of the whole route) | a lost confirmation: the payee never ships | the payee, and the payer to confirm |
| **Local lift, release as you wrote it** (seek toward the payee first; sign at a per-tally deadline) | No, if all four duties are kept and messages arrive within a known bound; otherwise yes, at any spacing (time-cut + simulation on restricted schedules) | walking away, taken from its direct partner | releases are attributable; a refuser looks dead | a giver to a dark party, until the outcome arrives; between two dark parties, locked (free schedules) | the payee, plus timely behaviour by everyone |
| **Leading mix** (release as written + committed give answers with commit + payee settles only by vote + recovery + chits carry proof) | No, under the duties and a delivery bound (complete at 3 honest; bounded otherwise). A commit later than a relay's deadline shorts it: for good under the final ranking, repaired under the repairable one | walking away, taken from its direct partner; a cheating payee is unwound | releases attributable; the payee's double vote is proof | a silent payee stalls everyone; a dark relay strands parties toward the payer beyond it | the payee, plus timely behaviour by everyone |
| **Sequential signing** (each participant signs over the one before; commit = chain complete) | No value layer modelled. Two conflicting chains: never with an honest last signer (complete at 3); always available to a lying last signer | the last signer can mint two commits or stall | a double link is proof; a withhold leaves none | any unsigned slot, forever, unless a timeout is added (which then splits or lets the withholder time a flip) | nobody for the normal case, if waiting forever is acceptable |
| **"Closed" step** (after a void, all sign "closed" to make it final) | No value layer modelled. Adds a permanent honest split if closure outranks fraud proof | one participant keeps a void open forever, for free | a signed "closed" is attributable; withholding is not | the void's finality, until every participant signs | every participant, online |
| **Secession** (an arc unanimously leaves a stuck lift) — a remedy, not a design | Only the stuck party's two direct partners carry the boundary imbalance (bounded, N=5) | timing which end node is imbalanced, one unit | the secede set and supersessions are signed | a secession blocked by any one arc member (no worse than before) | the whole arc, online and willing |
| **Partition unwind** (release final toward the payer; reversal wave toward the payee; ship on the payer's confirmation) | 3 parties: no, a failed sale (complete). 4+: the payer pays for a failed sale, its neighbour keeps the unit (simulation) | a spiteful mid-route release burns the payer's unit at no cost to the releaser | releases and reversals signed | until the wave finishes; a lost confirmation strands the payee's goods | the payee, plus the payer to confirm |
| **Human stall** (two-signed stall at the deadline; self-heals on a late commit or payee vote; else a high-key override) | No, at any decided outcome (bounded) | silence only: refuse to co-sign and the partner is locked, with no override allowed | stall halves and overrides signed; a refuser looks like an outage | one unit per stalled tally, until healed or a person acts, possibly forever | the payee, and a person with a high key |

**Reading across the rows.**
- *Splits:* every rule with several voters can be split by one lying voter unless its counts are hardened, and
  hardening brings stalls. The single-decider designs (payee decides, local lift) have no split to cause, but
  their decider's silence stops everything.
- *Timeouts:* rules that let a timeout free credit (silence, local lift) remove "stuck forever" and pay for it
  with a short party when a commit arrives late, or with an overlift.
- *Evidence:* in every design only a double signature proves itself. Silence and refusal leave nothing that
  tells an outage from a cheat (C9).
- *Gain:* outside ChipNet's rule and the referee + payee theft (since fixed), no tested cheat gained more than
  walking away from one tally.

---

## Per-statement findings

One entry per `docs/lift-model.md` statement the model touched, by its id, using the id's meaning **as
`docs/lift-model.md` defines it**. Where a topic file used an id in a different sense, the entry says so and
attaches the finding to the right mechanism. An id touched by several topics is reconciled here into one
verdict. Verdict column: *held* / *failed* / *bounded* (holds within a stated size/depth) / *ambiguous*.

### Premise (A19 / A20 / A21)

| id | Meaning | Verdict | Evidence |
|---|---|---|---|
| A19/A20 | No design withstands every collusion (A19); the design aims to make bad behaviour evident, documentable, consequential, painful, and rare (A20). | held as framing | Every single-vote split the model finds is **attributable** — the splitting node holds both of the cheat's conflicting signatures (`CorrectedVoteEquiv`, `ContainN5Equiv`, argued from the trace, not checked as a property). Ballot voting beyond its liar budget attributes a split only in the leaderless variant (`SplitAttributableToLiarRaw`, 13.99), at the price of unbounded delay; the proposer variant keeps delay bounded and cannot attribute (13.96). The recovery/silence/local studies land the *consequence* on the cheat at the chit layer in every single-cheat case. |
| A21 | Harm is repairable. | bounded (chit layer) | The recovery wave reverses a proven cheat's value back onto the cheat (`RecoveryVoteEquiv` and the position sweep, bounded + simulation); the independent audit's stronger test `NeverStuckShort` holds on 4–5 nodes (complete) but surfaces three repair preconditions — see **Code vs lift-model** and R27. |

A20's "evident, documentable" aim — read here through **attributability** (can the cheat be pinned to its own
signatures?) — is the lens for **Four questions per failure** below.

### Refusal and promise (R5, R18, R20, R21, R22, R23)

- **R20 — a refusal is *grounds for voters to vote* void, not a node-level void.** *This is the headline id.*
  - **Failed under the current rule.** The any-`NP`→void clause (`getRecordState` :657) lets a bare refusal
    void a node that has not yet locked, while a node that locked commit first keeps commit →
    `SettlementRefusalSplit` splits two honest parties (Atomicity violated, depth 14, bounded).
  - **Held under the corrected rule, within limits.** No split on the splitting topology — **complete**
    search (`CorrectedRefusalSplit`, 184.7 M distinct). Held across sizes/voter-mixes/faults in the breadth
    sweep (`CorrectedSoleReferee`, `CorrectedMixedVoters`, `CorrectedThreeReferees`, `CorrectedN4`,
    `CorrectedCrash`, `CorrectedLoss`) — all **bounded**, all `AllowVoteEquiv = FALSE`.
  - **But R20 fails under the corrected rule once a *voter* equivocates its vote** (`CorrectedVoteEquiv`,
    simulation). So R20's "at worst stall, not split" holds only below the equivocation budget (see R24).
  - *Implication for the statement:* R20 as written is correct and the code contradicts it. *For the code:*
    change `getRecordState` so an `NP` makes voters vote, not the node void; the corrected classifier is the
    fix (**Code vs lift-model**).

- **R21 — a participant may refuse before it promises (the originator abort).** *Held.* Honest refusal
  exercised under the corrected rule with a byzantine equivocator present, no violation (`CorrectedHonestRefuse`,
  bounded; `CommitWinsHonestRefuse`, exhaustive kernel). Under the **current** rule an honest refusal voids a
  node with **zero** void votes behind it (`CurrentHonestRefuse`, VoidSafety violated at depth 4) — another
  current-rule defect, same root cause as R20.

- **R22 — never-answers / honest-void-at-expiration.** *Held* where used correctly: an honest voter past the
  deadline signs a void **vote** (a `DeadlineVote` `NC`), and settlement rests on that signed vote, never on
  silence (`LiveRefereeNoPromise`, exhaustive — a non-promising participant drives the honest party to void on
  the referee's *signed* deadline `NC`; `TwoRefWeakDeadline`, the deadline race). **Miscitation to discount:**
  `silence.md` and `local-lift.md` cite R22 for "convergence" and for a silence→void reading — senses that do
  **not** match R22's text. Their convergence results are real but bear on the timeout/ledger mechanism, which
  has no clean lift-model id (see C9, H1); do not read them as R22.

- **R23 — a complete promise set before expiration → commit.** *Held.* A commit only ever forms on the
  complete promise set, on both rings and linear routes (`LinearSilent`, exhaustive — the sole-voter payee
  reaches commit only on `{P_A,P_B,P_C}`; `LiveResolve`/`LiveReferee`, exhaustive).

- **R5 — a linear (payment) route runs the same protocol as a ring, minus the closing chit.** *Held
  (mixed strength).* `LinearSilent` is **exhaustive** (1,108 distinct) and confirms the payee's word reaches
  the payer two ways — back along the route, and directly through a contact point. `LinearBasic` is **bounded**
  and, by its own caveat, reports **no reachability witnesses**, so its "no split on a line" pass is **not
  shown non-vacuous** — treat it as weaker than `CorrectedRefusalSplit`, which it mirrors. `LinearReferee`
  (bounded) holds but its containment checks are vacuous at that size.

- **R18 — each participant judges the terms.** *Held as framing only.* The choice of where to spend a vote
  rule's one unit of slack (asymmetric placement) is a per-proposal choice; the model shows the tradeoff
  (R24/C13) and does not pick a point.

### Votes, referees, consensus (R24, R25, R26)

- **R24 — two honest voters can disagree; and the single-voter exception.** *Held, with a precise shape.* The
  voting-rules sweep answers the three questions R24 leaves open, as **arithmetic** (closed-form, re-checked by
  enumerating every vote split for V = 1..7; six table cells backed by TLC runs, the rest closed-form only):
  - *May the counts differ (asymmetric)?* Yes — asymmetric rules are well-defined and obey the same bounds. At
    **even** voter counts an asymmetric (e.g. 3-commit / 2-void over 4) reaches the "sweet spot" that symmetric
    strict majority overshoots.
  - *Very small voter sets?* V=1 (sole voter/referee) is exclusive, no stalemate, tolerates `f = 0` — and a
    lone *byzantine* voter splits it (`CorrectedSoleRefereeEquiv`). V=2 strict = unanimity: its "tolerance"
    of one equivocator is a **pure stall**, safety without progress.
  - *When do honest voters stalemate?* Exactly when `CommitNeed + VoidNeed ≥ V + 2` — the hardening past the
    sweet spot that buys `f ≥ 1` tolerance. Witnessed reachable (`CorrectedAsymmetric` `ProbeStalemate`,
    simulation) and as a permanent lasso (`LiveStalemate`, complete).
  - *How the code expresses it.* The shipped corrected-majority rule set (A1) counts a two-way voter on both
    sides (a plain, monotone `count`) and declares its tolerance `equivocators`, with
    `CommitNeed + VoidNeed > V + equivocators`. The TLC confirmations above ran under `"neither"` counting (a
    two-way voter dropped from both tallies); the closed-form bounds do not depend on the counting mode
    (backlog `debt-tallynet-formal-corrected-plain-count` re-confirms them). Commit-wins' code fixture also
    differs from the formal `CommitCountCW`/`VoidCountCW` pair: it counts an equivocator's void face, and its
    counted commit grades `final` rather than `final-unless-double`.

  The three bounds, in words: a rule is **exclusive** iff `CommitNeed + VoidNeed > V`; it tolerates `f`
  equivocating voters without a split iff `CommitNeed + VoidNeed − V > f`; a full honest turnout always decides
  iff `CommitNeed + VoidNeed ≤ V + 1`. *Implication for the code:* `settlesUnder` can express only symmetric
  floor-plus-fraction rules — it **cannot** state the asymmetric or sub-majority rules the sweep explored
  (**Code vs lift-model**).

- **R25 / R26 — a deciding majority may record commit; the block proves itself (usable no matter who
  delivers it).** *Held, load-bearing.* The self-proving commit block is why a pulled or relayed copy settles a
  stranded party (`DeliverSilentReferee`/`DeliverSilentContact`/`LinearSilent`, reachability witnesses) and is
  the mechanism behind commit-wins' heal and recovery's "payee-side chits stand" (`CommitWinsConverge`
  exhaustive; `RecoveryVoteEquiv` bounded). R26 is held as its own observer (`HoldsOutcome`) in the delivery
  study.

### Delivery and propagation (R27, R28, R29, R30, R31, R32)

- **R27 — bound to propagate (each party records the result on the tally where it received value, so the
  result flows one direction).** *Held as modelled* — the one-way flow is the delivery model's input, and the
  relay around the self-interest circuit carries a referee's lone vote to everyone once one party holds it
  (`RefereeSilent`, exhaustive; `DeliverSilentNoHelp`, exhaustive). The recovery **wave runs the opposite
  direction** (payer-ward), checked in order (`WaveOrdered*`, bounded).

- **R28 — obliged to answer (an honest referee answers anyone who asks).** *Held (reachability).* A stranded
  party reaches the outcome by pulling a referee's merged copy (`DeliverSilentReferee`, bounded + witness). The
  "always eventually" strengthening is **not** checked (it is liveness and needs the unmodelled retransmit loop).

- **R29 — may answer.** *Touched only as the "may answer" tier*; the committed delivery configs model R28
  (referee) and R32 (contact point). Not separately verified.

- **R30 — keep asking.** *Not cleanly exercised.* `silence.md`/`local-lift.md` cite R30 for "freeing credit" —
  a sense that does **not** match its text. The retransmit/keep-asking loop (`onRecoveryTick` in the design) is
  the thing those studies abstract with "fair delivery" and is **not modelled**. No clean verdict.

- **R31 — the circular self-interested path all the way round (a lift closes the loop through its members'
  self-interest; a broken circuit strands the party beyond the break).** *Held, in its broken-circuit reading.*
  A silent participant strands the party beyond it, which **loses nothing but stays pending** unless a voter or
  contact point reaches it — `RemoteStranded` / `PayerStranded` hold over **complete** graphs
  (`DeliverSilentNoHelp`, `LinearSilent`), all three clauses exhibited. **Miscitation to discount:**
  `silence.md`/`local-lift.md` additionally use R31 for "append-only ledger," which is not its text — that is
  the timeout/release mechanism, no clean id.

- **R32 — contact point.** *Held (reachability).* A published contact point routes around a silent node in
  both directions (`DeliverSilentContact`, bounded + witness). The delivery study notes a **modelling decision
  to review**: a bare referee has no inbound channel in the tiered model, so `DeliverSilentReferee` makes the
  referee a contact point — what it tests is the referee *answering*, not how it was fed.

### Consequences and containment (C2, C3, C4, C5, C6, C7, C8, C9)

- **C2 — consequences land on the bad actor.** *Held at the chit layer for every single cheat* (recovery/local
  studies, bounded + simulation; **run-backed**). *Failed for one coalition:* the referee + payee frozen-wave
  theft bills an honest intermediary (`scratch-PayeeRefereeFrozenShortProbe`, simulation witness) — the one C2
  break in the payee-decides study. It is **closed by the frozen-wave fix** (`PayeeRefereeFrozenFix`, bounded —
  the honest parties finish the frozen unwind, coalition nets 0).

- **C3 — short-term harm falls on the immediate partner.** *Held (chit layer, bounded + simulation).*
  Collusion moves the −1 only between co-conspirators; the honest partner is never left holding it
  (`RecoveryCollude`/`RecoveryColludeOff`, `ColludeNoStrand`). **Run-backed.**

- **C4 — harm is limited to the partner and its accepted risk.** *Held for every participant-cheat seat*
  (`RecoveryPayer`/`RecoveryPayee`/`RecoveryCircular`/`RecoveryCircularOrig`, bounded + simulation). *Ambiguous
  for the referee seat:* the honest **nominator** bears the −1 (`RecoveryReferee`, `NominatorBears`), read as
  the nominator's accepted risk, not a clean pass. **Run-backed.**

- **C5 — harm should not propagate beyond a direct partner.** *The most-tested containment id.*
  - *Held* under promise double-signing (`ContainN5Promise`, bounded; `EdgeAtomicity` under corrected,
    bounded).
  - *Failed* under **one vote-equivocating voter at strict majority** — the split reaches parties two tally-hops
    from the cheat (`ContainN5Equiv`, Containment + EdgeContainment violated, simulation). A minority of one
    voter, **not** the C6 deciding-majority exception.
  - *Restored* by a hardened threshold `CommitNeed + VoidNeed ≥ V + 2` (`ContainN5Tolerant`, bounded) — at the
    cost of a reachable honest stalemate.
  - *At the chit layer, held remote too:* recovery leaves no honest party short, remote included
    (`RecoveryContainN5`, simulation only). **Run-backed (chit layer).**
  - *Local-lift L0 breaks C5* as written (receivers release without seeking first), remote short witnessed
    (`scratch-LocalRemoteShortBSW`, steered simulation); restored only on timely schedules with the seek-arm
    fix (`LocalFallbackSilentTimely`, restricted-schedule bounded). See decision #5.

- **C6 / C7 — voters are the exception (a deciding *majority* can stall everyone; a prudent participant
  refuses an untrusted deciding majority).** *Held and priced.* One honest referee is **safe and live**: it
  never splits anyone, resolves to commit when all promise and to void on its own signed deadline `NC`
  (`LiveReferee`/`LiveRefereeNoPromise`, exhaustive; `RefereeTwoByzN4`, bounded — see the vacuity note on
  `RefereeTwoByz` below). Its failure modes are *its own*: silent **before** voting it stalls everyone
  (`RefereeSilent`, exhaustive, `StallPermanent`); byzantine it splits everyone
  (`CorrectedSoleRefereeEquiv`). A second referee **buys nothing for safety and can cost it** — two referees
  are only as safe as the rule binding them (`TwoRefUnanimity` stalls on a 1–1 race; `TwoRefWeakDeadline`
  splits on an honest deadline race with no malice; `TwoRefAsymEquiv` splits under one equivocating referee).
  *This answers C7's open question for these sizes.*

- **C8 — the outcome is fixed and consistent across the chain (in the signatures).** *Failed under current,
  held under corrected (below the equivocation budget), traded under commit-wins.*
  - Current: violated (`SettlementRefusalSplit`, depth 14).
  - Corrected: held — **complete** at N=3 (`CorrectedRefusalSplit`), bounded at N ≤ 4 and N = 5; **violated by
    vote equivocation** (`CorrectedVoteEquiv`, `ContainN5Equiv`) or any non-exclusive rule
    (`CorrectedSubMajority`, simulation).
  - Commit-wins: C8 is **traded from a state invariant to a convergence guarantee** — transiently violated by
    design, permanently restored wherever the proof travels (`CommitWinsConverge`, exhaustive kernel; argued +
    probed larger). Do not read commit-wins' "Atomicity not checked" as a pass or a fail — it is deliberately
    replaced by `ConvergesCommit`.

- **C9 — a node cannot conclude void from silence; only signed evidence proves death.** *Held throughout.* A
  locked outcome never flips under current/corrected (`Finalize` writes from pending only, the `releaseOnce`
  lock); a void lock always has a signed `NC` behind it (`VoidSafety`, checked in every corrected run — except
  the current rule, which violates it, `CurrentHonestRefuse`). The payee-decides study sharpens C9: with no
  deadline vote, **only the payee's signed void proves death** — a timed-out lift is never known finished
  without it.

### Stalls, clocks, capacity (C11, C12, C13, H1)

- **C11 — clocks need not agree.** *Held (bounded).* Crash and loss configs let a vote and a deadline vote
  race with no split (`CorrectedCrash`/`CorrectedLoss`, bounded); the late-commit-after-deadline case is the
  designed skew window (`PayeeReferee`, bounded). Clock skew itself is not a separate modelled variable.

- **C12 — failing to record harms only self / partner.** *Held (chit layer, bounded + simulation).* A party
  that stalls the recovery wave is the only one left short mid-wave (`WaveReached` gate); a payee that skips the
  referee's receipt forfeits only its own payment (`FullUnwindEvenPR`). **Run-backed (chit layer).**

- **C13 — a fully promised lift breaks (stays pending) only when the votes cast cannot reach a deciding
  count.** *Held, positive and negative halves.* Positive: under fairness every honest party finalises if the
  rule obeys `CommitNeed + VoidNeed ≤ V + 1` — **complete** on `LiveResolve` (N=3) and `LiveResolveRace` (N=2).
  Two of C13's three named stall causes witnessed as **permanent** lassos (complete): a silent needed voter
  (`LiveBreakSilent`) and an honest stalemate under a hardened rule (`LiveStalemate`). The third cause (vote
  equivocation) is witnessed only as a reachable *state* (`CorrectedAsymmetric` `ProbeStalemate`), not a lasso.

- **H1 — unreserve: stop holding capacity for a stuck chit.** *Reasoning only.* Reserved capacity is outside
  the model; the unreserve cost of silence and of a withhold-then-reveal is argued in the payee-decides and
  silence studies, not measured. The one place capacity is made concrete is the overlift layer (`Bound = 1`,
  `SilenceOverlift` / `LocalConfirmRaceA`) — see **Four questions**.

---

## Four questions per failure

The premise (A19/A20): no design withstands every collusion, so the aim is to make bad behaviour evident,
documentable, consequential, painful, and rare. For each **way a lift goes wrong** under each **rule tested**,
the four questions. **Gain and loss are reasoning over the signature model unless a chit-layer run (Recovery /
Silence / Local / audit) backs them — marked `[run]` where a run does, `[reasoning]` otherwise.** Where a
(failure × rule) cell has no run behind it, it says "argued" or "not run" rather than inventing an answer.

### Split — two honest parties lock opposite outcomes

| Rule | Who does it take? | What can they gain? | Who gets hurt? | What proof is left? |
|---|---|---|---|---|
| **current** (any-`NP`→void) | **one** promise double-signer; no vote, no bad luck needed — reorder alone (`SettlementRefusalSplit`) | nothing taken at this layer `[reasoning]` — the split is a disagreement, not a transfer | two honest parties on a shared tally, one commit / one void; both locks final `[reasoning]` on monetary cost | the cheat's `P` and `NP` both exist and are held by the splitting parties (attributable) |
| **corrected, strict majority** | **one** voter that equivocates its *vote* (`CorrectedVoteEquiv`); below that budget, no split at all | nothing taken `[reasoning]` | two honest parties opposite — remote parties included on a 5-ring (`ContainN5Equiv`) `[reasoning]` | both of the voter's `C` and `NC` held by the splitting nodes (attributable) |
| **corrected, asymmetric (3,2 over 3)** | **no split** — bound tolerates `f = 1` (`CorrectedAsymmetric`, bounded) | n/a | n/a (the cost moves to a stall, below) | n/a |
| **corrected, sub-majority (2,2 over 4)** | **nobody** — an honest refusal race alone splits it (`CorrectedSubMajority`, simulation); the rule is non-exclusive | nothing taken `[reasoning]` | two honest parties opposite, no malice at all | both honest votes exist; no cheat to attribute — the *rule* is at fault |
| **one referee (1,1)** | a **byzantine** referee that equivocates its vote (`CorrectedSoleRefereeEquiv`); an honest one never splits | nothing taken `[reasoning]` | the two honest participants it serves | the referee's `C` and `NC` both held (attributable) |
| **two referees (2,2)** | **no split** — stalls instead (below) | n/a | n/a | n/a |
| **two referees (2,1)** | **one** equivocating referee (`TwoRefAsymEquiv`, simulation) | nothing taken `[reasoning]` | the honest participants | the referee's two faces at different nodes (attributable) |
| **two referees (1,1)** | **nobody** — an honest deadline/refusal race splits it (`TwoRefWeakDeadline`, simulation) | nothing taken `[reasoning]` | the honest participants, no malice | honest votes only; the rule is at fault |
| **commit-wins** | split is **transient** — it heals to commit (`CommitWinsConverge`, exhaustive kernel); no permanent split among parties the proof reaches | — | only a party the proof cannot reach (crash / two cuts) stays short `[run]` (`CommitWinsTwoCuts`: C and D short, named) | the self-proving commit block (R25/R26) |
| **payee-only** | split impossible — one voter signs one face (`PayeeHonestCommit`, bounded) | — | — | — |
| **local-lift L0 / L1** | no voters, so no vote split; the failure is a *release* short, not a split (see Stuck/Short) | — | — | — |

### Stuck / stalemate — parties hang pending forever

| Rule | Who does it take? | What can they gain? | Who gets hurt? | What proof is left? |
|---|---|---|---|---|
| **corrected, asymmetric / hardened** | an honest full turnout past the sweet spot (`CorrectedAsymmetric` `ProbeStalemate`; `LiveStalemate`, complete lasso) | nothing — stall, not transfer `[reasoning]` | everyone's credit held pending `[reasoning]`; H1 capacity cost | votes split but short of either count — no wrong lock |
| **one referee, silent before voting** | the single referee going quiet (`RefereeSilent`, exhaustive, `StallPermanent`) | nothing `[reasoning]` | everyone pending; the C6/C7 single-point-of-trust stall | no vote face ever exists — silence, which C9 says proves nothing |
| **two referees (2,2)** | a 1–1 honest referee race (`TwoRefUnanimity`, bounded) | nothing | everyone pending | both vote faces exist, short of 2 each |
| **silent needed voter (unanimity)** | one silent voter in every quorum (`LiveBreakSilent`, complete lasso) | nothing | everyone pending forever | one vote cast, neither count reachable |
| **payee-only, silent payee** | the sole payee going quiet (`PayeeSilent`/`LivePayeeSilent`, complete lasso) | nothing | **everyone** — no clock can void (R24 single-voter rule by design) | nothing — silence looks like an outage (C9) |

### Reversed / late-flip — a settled outcome moves (commit-wins and the chit layer)

| Rule | Who does it take? | What can they gain? | Who gets hurt? | What proof is left? |
|---|---|---|---|---|
| **commit-wins, late flip** | a voter that withholds a pivotal `C` and reveals it late (`CommitWinsVoteEquiv` `ProbeNoByzPivotFlip`, bounded); needs `f = max(0, CommitNeed+VoidNeed−V)` equivocators — the same budget as a corrected permanent split | the cheat chooses **when** the cancelled-looking lift turns committed; the monetary overlift (capacity re-lent meanwhile) is **not modelled** `[reasoning]` | whoever released capacity against the apparent void `[reasoning]`; at the chit layer, nobody short once recovery runs `[run]` | the self-proving late `C`, held after the void lock (proves it arrived late) |
| **recovery (commit-wins + reversal)** | an honest party clawing back value after a proven double vote; the cheat reverses nothing it should not (`ByzAttachRecovery` can jump the queue, never cross the boundary) | the cheat nets **no more than walking away** — coalition pinned at −1 (`RecoveryCollude`, bounded + sim) `[run]` | the **cheat** bears −1 (`XBearsAmount`); for a referee cheat, the honest **nominator** bears it (`RecoveryReferee`, simulation witness) `[run]` | the double-vote proof rides the reversal chit (a chit must carry its proof — audit `nocarry4` **fails** without it) |
| **recovery, dead-lift revive** | **non-exclusive counts** (2/2 over 4) — even a slow honest voter revives a voided lift, no cheat needed (`scratch-RecoveryDeadLiftHonestRevive`); strict majority 3/3 blocks it (`RecoveryDeadLiftMajority`) | — | the cheat (−1) if one exists; otherwise a threshold artifact, repaired onto X `[run]` | the completing `C` plus the honest void set |
| **payee + timekeeper referee, frozen-wave theft** | a referee + payee **coalition** — expired first, receipt later, freezing the unwind mid-wave (`scratch-PayeeRefereeFrozenShortProbe`, simulation) | +1 moved from an honest intermediary to the payee `[run]` — the one coalition that beats walk-away in the study | an honest intermediary who neither chose the referee nor skipped a receipt (C2/C4/C5 break) `[run]` | the referee's receipt + expired pair is self-proving byzantine evidence — **closed by** `PayeeRefereeFrozenFix` (honest parties finish the wave, coalition nets 0) |
| **silence, withhold-then-reveal overlift** | a payee delaying its vote past the deadline so a partner reuses freed room, then revealing commit (`scratch-SilenceOverliftWitness`, simulation) | an honest giver pushed to owe **2** where its limit `Bound` is 1 `[run]` | the giver that reused the freed capacity `[run]`; `Cap = 1` bounds it (`SilenceOverliftCap`) | the late commit proof plus the timeout chit on the same tally |
| **local-lift L2a overlift** | the release/confirmation race (`scratch-LocalOverliftProbe`, simulation) | overlift no deeper than `BoundL + 1` `[run]` (`LocalConfirmRaceA`) | the honest party holding 2 against a limit of 1 `[run]` | release and re-assert chits on one tally; silence/refusal/outage otherwise look identical (C9) |

**Containment and attributability, concretely (C5 / A20):** every single-vote split the model produces is
**attributable** — the splitting node holds the conflicting signatures — but attribution is argued from the
trace, not checked as a property. Ballot voting splits only beyond its liar budget, and there attribution is a
variant choice: kept by the leaderless variant (13.99) at the cost of unbounded delay, given up by the proposer
variant (13.96) for bounded delay. Containment *holds* under promise double-signing and *fails* under a single equivocating voter
at strict majority (C5 entry). At the chit layer, a proven cheat's loss is contained to the cheat or its
direct partner in every single-cheat run; the only containment breaches are the **sub-majority / non-exclusive
rules**, the **vote-equivocation-at-strict-majority split**, the **referee → nominator** transfer, and the
**frozen-wave coalition** (closed by its fix).

---

## Code vs lift-model

Every place the code and the lift-model's statements disagree, and which the model's runs support.

1. **The refusal rule — the one live disagreement.** The code (`getRecordState` :655-659) runs the **current**
   rule: any `NP` voids, checked before the votes. `docs/lift-model.md` R20 says a refusal is only *grounds for
   voters to vote* void. The model shows the current rule **splits two honest parties**
   (`SettlementRefusalSplit`, depth 14) and voids on a bare refusal with no vote behind it (`CurrentHonestRefuse`,
   VoidSafety depth 4); the corrected rule does neither on the same topology (`CorrectedRefusalSplit`,
   **complete**, 184.7 M distinct). **The model supports the lift-model over the code.** This is decision #1.
   *Note the three-way doc disagreement:* `docs/lift-model.md` R20 (refusal = grounds for voters) and tallynet
   `design.md` (a node may void on a refusal alone) genuinely disagree, and **the code follows `design.md`'s
   reading — the reading that splits.** The report names both; neither doc is edited here.

2. **`settlesUnder` cannot express the rules the sweep explored.** `settlesUnder` (`types.ts:182`) is
   `count*2 > totalWeight && count*thresholdDen >= thresholdNum*totalWeight` — a strict-majority floor plus a
   symmetric fraction, the same predicate for commit and void. Consequences the model establishes:
   - It accepts **only symmetric, exclusive** rules — the floor forces `CommitNeed + VoidNeed > V` always, so
     tallynet **cannot be configured into a non-exclusive (splitting) rule** like `CorrectedSubMajority`. That
     is a safety property by construction, confirming the doc-comment's own claim.
   - It **cannot express an asymmetric pair** (one fraction, both sides), so R24's asymmetric family — the only
     way to hit the sweet spot at even voter counts — is outside tallynet's configurable space. Whether to
     widen it is decision #3. (The same fraction means different tolerance at different sizes — "2/3" of 3 is
     still 2 of 3 and tolerates no equivocator; counts, not fractions, say what a rule guarantees.)

3. **Commit-wins is a candidate, not in code.** The `Refinalize` void→commit re-lock is a proposal (decision
   #4). Its heal is real (`CommitWinsConverge`, exhaustive) and its cost is a cheater-timed late flip
   (`CommitWinsVoteEquiv`); the monetary damage of the timing is reasoning, bounded in principle by the
   recovery layer (also not in code).

4. **The local-lift release rule is a candidate, not in code.** As written (seek first, sign at a per-tally
   deadline) it keeps containment only under the four duties, a delivery bound, and the tightening "answer with
   the commit if your give is committed" (decision #5).

5. **Two audit-surfaced code preconditions for any recovery/reversal design** (from the independent model,
   complete at 4–5 nodes): a reversal chit **must carry its proof** (`nocarry4` **fails** without it), and **any**
   double vote must count as proof, not only one decisive in the holder's view (`pivotal4` **fails**). Both are
   the same shape as the `equiv-submajority` stranded wave. If a recovery layer is ever built, these are hard
   requirements, not options.

---

## Completeness legend

Used consistently above. A result is only as strong as its search.

- **complete** — exhaustive within the stated constraint (every reachable state explored). The only complete
  *safety* search of the corrected rule is `CorrectedRefusalSplit`, and only over the graph its `ExploreFrontier`
  stopping constraint leaves (soundness argued, not checked). Other complete searches: the liveness kernels
  (`LiveResolve`, `LiveResolveRace`, `LiveBreakSilent`, `LiveStalemate`, `LivePayeeResolve`, `LivePayeeSilent`,
  `LiveReferee`, `LiveRefereeNoPromise`), the directional-delivery configs (`DeliverSilentNoHelp`,
  `LinearSilent`, `LocalDirectOff`, `RefereeSilent`), the commit-wins/void-wins kernels (`CommitWinsConverge`,
  `VoidWinsConverge`, `CommitWinsCrashHeal`, `CommitWinsHonestRefuse`, `CommitWinsStalemate`,
  `CommitWinsBreakSilent`), and the independent audit's small configs.
- **bounded** — a breadth-first search stopped at a depth or a timer, not a complete graph. **The "bounded"
  state counts in the files are timeout snapshots, not state totals** — do not read them as sizes. Everything
  with a cheater at size > 3–4 is bounded (plus simulation). A "holds" that is really bounded is **not a proof**.
- **simulation** — random runs; a witness that something *can* happen, never that it cannot. Every *failing*
  result in the voting-rules, containment and payee-abuse studies is a simulation hit; many greens are
  bounded + simulation.
- **argued** — closed-form arithmetic or prose, no run. The three voting-rules bounds, most of the rule × size
  table, the recovery sound-undo knob rows, and the MyCHIPs issue verdicts are argued.

**Weak passes flagged, not counted as clean greens:** `RefereeTwoByz` has only one honest participant, so
Atomicity *cannot* fail there — the real "no split" result is `RefereeTwoByzN4`. `LinearBasic` reports no
reachability witnesses, so its pass is **not shown non-vacuous**. `SettledNoHonestShort*` (recovery/silence) is
conditioned on "the wave has fully run" and is vacuously true where the wave never finishes. `RemotePartyNeverShortTC`
(silence) can hardly fail (the payee gives on no tally) — the real containment check there is `EdgeContainmentTC`.
`FrozenShortHealed` (silence) is near-vacuous — its theft-state antecedent was never reached in the runs.
