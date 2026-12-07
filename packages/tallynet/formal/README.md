# TallyNet formal settlement model

A TLA+ model of the lift **settlement phase** at the level of signed facts — which signed
faces (`P` promise, `NP` refusal, `C` commit-vote, `NC` void-vote) each node holds, and what
each node has irrevocably finalised. No route discovery, no value arithmetic, no cryptography:
"unforgeable" is structural (no action can create a face bearing another node's signer id).
The settlement rule mirrors the **code as it runs today** (`src/consensus/participant.ts`
`getRecordState` :655-730; majority math `settlesUnder`, `src/discovery/types.ts`), and the
finalisation lock mirrors `releaseOnce` (:884-905): first finalisation wins, a later-arriving
refusal never flips a locked decision.

- `Settlement.tla` — the generic module: constants, actions, the `ClassifyCurrent` settlement
  classifier (one named operator — the swap point for a corrected rule in follow-up work), and
  the `Atomicity` invariant.
- `SettlementRefusalSplit.tla` / `.cfg` — the first checked configuration (TLC configs cannot
  express tuples, so route constants are defined in the companion module and substituted via
  `<-`, the pattern of MyCHIPs DSR's `LiftsExample.tla`).
- `bin/tlc`, `bin/sany` — wrappers over `tla2tools.jar`. Set `TLA2TOOLS=/path/to/tla2tools.jar`
  or place the jar at `~/bin/tla2tools.jar`
  ([download](https://github.com/tlaplus/tlaplus/releases)). Dev-only; not wired into
  `yarn test`. `bin/tlc` always passes `-deadlock` (which *disables* TLC's deadlock check): a
  settled lift is a quiescent terminal state, not an error.

Run (one command per config, from this directory):

```
./bin/sany Settlement.tla SettlementRefusalSplit.tla   # fast syntax/level check
./bin/tlc SettlementRefusalSplit.tla                   # model check (picks up the .cfg)
```

## Findings

### SettlementRefusalSplit — the refusal split under the current rule: Atomicity VIOLATED

Config: ring `A–B–C`, `Voters = Participants = {A,B,C}`, `Byzantine = {C}`, threshold `1/2`
(plain strict majority), equivocation rule `"neither"` (an equivocator counts in neither tally
but its weight stays in the total), no crashes, no message loss, no byzantine vote
equivocation, deadline beyond the tick horizon (deadline voids quiescent — the split is a
pre-deadline safety violation).

Result (TLC 2026.12.03, 4 workers): **invariant `Atomicity` violated** at depth 14.
5,115,088 states generated, 1,432,003 distinct, in 19 s.

The counterexample, condensed (it is exactly the known refusal split):

1. `A` and `B` (honest) each sign `P`; `C` (byzantine) signs **both** `P` and `NP` and injects
   them as separate messages, so the two faces travel independently.
2. `C`'s `P` reaches both `A` and `B`; each now sees the complete promise set
   `{P_A, P_B, P_C}` and votes commit — `C_A` and `C_B` exist, a commit majority (2 of 3).
3. `A` holds `{P_A, P_B, P_C, C_A, C_B}` with **no `NP` yet** → classifier says commit → `A`
   **finalises commit** (the release lock).
4. `C`'s `NP` delivers *after* step 3. It reaches `B` first: any-`NP`-voids (checked first in
   `getRecordState` :657) → `B` **finalises void**. When the `NP` finally reaches `A`, `A`'s
   decision is already locked commit.
5. `decision[A] = "commit"`, `decision[B] = "void"` — one tally edge committed, another voided,
   from a single equivocating participant. No message loss needed; reorder alone.

Bearing on `docs/lift-model.md`:

- **R20** ("a participant that signs both a promise and a refusal can at worst stall the lift,
  not split it") — **contradicted** by the current code: the any-`NP`→void clause, checked
  before the majority tallies, lets a refusal alone void a node that has not yet locked, while
  a node that locked commit first keeps its commit.
- **C8** (a lift's outcome is fixed and consistent across the whole chain) — **violated** in
  the transient locked state above.

The model confirms the current `getRecordState` rule (any-`NP`→void, checked first) admits a
refusal split; it is the transient counterpart of the residual race noted at `releaseOnce`
(participant.ts :896-902). Whether and how to correct the rule is the follow-up ticket's
concern (a `RefusalRule` constant selecting a corrected classifier) — this model tests and
reports, it does not decide, and `docs/lift-model.md` is not edited.

## Notes for extension

Mechanisms already present but quiescent in the checked config: referee (non-participant)
voters (`Voters \ Participants`, reachable to/from every node), linear routes (`Polylines`,
whose closing link is a payee→payer message path, not a tally), crashed nodes (`Crashed` /
`Crash(n)`), message loss (`AllowLoss` / `Drop`), deadline voids (`Expire` / `DeadlineVote`),
byzantine vote equivocation (`AllowVoteEquiv` / `ByzVoteEquivocate` — with it enabled the same
config still violates Atomicity, via a hybrid witness whose commit majority includes the
equivocator's own `C`; 12.7 M states, 53 s).

Do **not** add TLC symmetry sets over `Participants`: the route ring is ordered and the
byzantine node is distinguished — a symmetry declaration here would be unsound. (Symmetry over
interchangeable referees is a later optimisation.)
