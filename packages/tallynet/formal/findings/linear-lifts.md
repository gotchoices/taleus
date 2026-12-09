# Linear lifts: a payment route instead of a ring

**Question.** Does a linear (payment) lift, payer → relay → payee, stay as safe as a circular one?
And if the relay goes silent, does the payer still hear the payee's word, either back along the route
or directly through a contact point?

**Setup.**
- Route `A → B → C`: payer `A`, relay `B`, payee `C`. Two tallies, `A–B` and `B–C`. The payee→payer
  link `C→A` carries messages but is not a tally. Each config checks this at startup.
- `LinearBasic`: all three vote (2 of 3 needed). The payee `C` double-signs its promise (promise and
  refusal). No crashes, no lost messages, no deadline, corrected rule. Everyone may send to everyone.
- `LinearSilent`: the payee `C` is the only voter (1 needed). The relay `B` may crash at any point
  (the case studied is promise, then crash). Nobody double-signs, no deadline. The result travels one
  way only: `C → B → A` ("back along the route"). A variant adds `C` as a contact point that the payer
  may pull from ("directly through a contact point").
- Left out: a silent payer or payee (endpoint incentives), lost messages, "always eventually"
  delivery, longer lines.

**Results.**

| Claim tested (plain words) | Result | How searched | Configs |
|---|---|---|---|
| The `C→A` closing link is not a tally (only two tally edges) | holds (startup check) | complete | LinearBasic, LinearSilent |
| No split on a line with a double-signing payee; void only on signed void votes (six invariants) | holds | bounded + simulation | LinearBasic |
| No split on a line with a silent relay (four safety invariants) | holds | complete | LinearSilent |
| With no help, once `B` is down without the result, payer `A` can never get it | holds | complete | LinearSilent |
| The payee commits while the payer, beyond the silent relay, stays pending | witness found | simulation | LinearSilent |
| With `B` up, the payee's word reaches the payer back along the route | witness found | simulation | LinearSilent |
| Payer gets the result by pulling the payee's contact point around the silent relay | witness found | simulation | LinearSilent (scratch variant) |
| A line still needs every participant's promise to commit | witness found (in every witness trace) | simulation | LinearSilent |

**Lift-model statements.**
- R5 — held: same protocol on a line; both ways for the payee's word to reach the payer shown
  reachable. The "endpoints' incentives differ" half is untested here.
- R31 — held for the linear half: as an invariant (complete) and as a reachable stranding.
- R26 — held: the pulled block settles the payer whoever delivered it.
- C8, C5 — held: `Atomicity` / `EdgeAtomicity` on a line (complete in `LinearSilent`, bounded in
  `LinearBasic`).
- R20, R24 — held (bounded): `VoidSafety`, a void needs signed void votes.

**Caveats.**
- `LinearBasic` is bounded only: complete through depth 18, into 19, plus random runs. The complete
  search is deferred (estimated 2–3 h).
- `LinearBasic` reports no "commit is reachable / void is reachable" witnesses, so its pass is not
  shown to be non-vacuous. The comparison is to shallow failures on the ring under the old rule.
- `Containment` / `EdgeContainment` cannot fail in `LinearBasic`: with the payee as the double-signer,
  no tally edge is remote from it. They are listed but say nothing here.
- `LinearSilent` has one voter, the payee, so a vote split is impossible by construction. Its safety
  pass mainly shows the one-way delivery adds no split.
- `PayerStranded` is only meaningful because of an argued step (messages are copies of the sender's
  held set; no double-signers). The body asks a reviewer to confirm it.
- The committed `LinearSilent.cfg` has no contact point. The rescue exists only as a scratch variant,
  not in the repo.
- The model differs from the ticket sketch on purpose: no direct `C→A` result push, since that would
  make stranding impossible. The body flags this as the thing to check on review.

## Configurations

  The 13.48 **linear-lift configs** are the first to route a lift on a **linear** (payment)
  route `<<A,B,C>>` (`Polylines`) instead of a ring — the closing link `<<C,A>>` is a payee→payer
  message path, **not** a tally, so `TallyEdges = {{A,B},{B,C}}` (one edge fewer than a ring),
  pinned by a startup `ASSUME` (see below):
  - `LinearBasic` — `Settlement` companion; the linear counterpart of `CorrectedRefusalSplit`
    (corrected rule, `Byzantine = {C}`, strict majority 2/2): all six invariants hold (bounded;
    exhaustive deferred).
  - `LinearSilent` — `SettlementDelivery` companion; payee `C` sole voter, silent interior `B`,
    result routed `C→B→A` "back along the route": `PayerStranded` (R31's linear half) holds
    **exhaustively**, and the two R5 tiers — payer stranded with no help, payer reaches the
    outcome by pulling contact point `C` — are each a `Probe*` witness.

---

*The sections below are the detailed records written with each run.*

## 13.48 linear lift (R5/R31) — the model's first non-circular route

Every config above routes a lift around a **ring** (`Cycles`). This section activates the
`Polylines` machinery (`PolyEdges`/`PolyClosing`/`TallyEdges`, carried since 13.1 but
quiescent) and checks a **linear** (payment) route for the first time: payer `A` → interior `B`
→ payee `C`, written `<<A, B, C>>`. It answers **R5** (*"a linear lift runs the same protocol as
a circular one, minus the final chit back to the originator; in place of that tally, the payee's
word reaches the payer directly through a contact point or back along the route"*) and **R31**'s
linear half (*"a linear lift closes the same loop through the communication between its two
endpoints"*).

**The one structural fact that distinguishes a line from a ring.** The route `<<A, B, C>>` has
tally edges `{A,B}` and `{B,C}` but **no `{C,A}` tally**. The closing link `<<C,A>>` is a payee→
payer *message* path (it is in `PolyClosing` ⊆ `MsgEdges`, so promises and votes still flow over
it in the broadcast model) but it carries **no shared record to finalise** — `TallyEdges`
excludes it. So `EdgeAtomicity`/`EdgeContainment` range over **two** edges on this route, not the
three a ring of the same length would have. Both linear configs pin this at startup with
`ASSUME TallyEdges = {{A,B},{B,C}}` / `ASSUME {C,A} \notin TallyEdges` / `ASSUME <<C,A>> \in
MsgEdges`; TLC evaluates every `ASSUME` before model-checking, so **the runs below are
themselves the confirmation** that the closing link is excluded from the tally set (a false
`ASSUME` aborts TLC at startup). This is the single most important check of the ticket, and it
holds.

### LinearBasic — the corrected rule on a linear route: NO VIOLATION (bounded; exhaustive deferred)

Config: the direct linear counterpart of `CorrectedRefusalSplit` — `Polylines = {<<A,B,C>>}`,
`Cycles = {}`, `Voters = Participants = {A,B,C}`, `Byzantine = {C}` (equivocates its promise
P/NP), strict majority `CommitNeed = VoidNeed = 2`, `RefusalRule = "corrected"`,
`AllowVoteEquiv = FALSE` (route **shape** is the new variable here, not the fault — vote
equivocation is covered on the ring), `AllowHonestRefuse = FALSE`, deadline beyond the tick
horizon, `NetGC = TRUE`, `CONSTRAINT ExploreFrontier` (same soundness argument as
`CorrectedRefusalSplit`). The `.cfg` checks all six invariants `TypeInvariant`, `Atomicity`,
`EdgeAtomicity`, `VoidSafety`, `Containment`, `EdgeContainment`.

Result (TLC 2026-12-07, 4 workers, `-fpmem 0.5`, local-disk `-metadir`): **no violation.** A
bounded BFS chunk (~6 min, stopped clean) cleared the complete frontier through depth 18 and
into depth 19 — 94,248,821 states generated, 16,738,861 distinct — and a random-trace pass
(`-simulate -depth 100`, ~4 min) checked 37,548,643 states across 543,926 traces (trace length
mean 18). Neither found a violation of any of the six invariants. Depth context: every violation
the *current* rule exhibits on the ring is shallow (`VoidSafety` at depth 4, `Atomicity` at depth
14), and this BFS cleared the complete frontier well past both. The route is one tally edge
smaller than the N=3 ring (`CorrectedRefusalSplit`, 184.7 M distinct exhaustive), so the state
space is near it; the **exhaustive finish is deferred out-of-band** exactly as the other N=3
corrected runs are (rerun fresh, local-disk `-metadir`, `-fpmem 0.5`; plausibly 2–3 h).

`Containment`/`EdgeContainment` are **vacuous-safe** at this size and listed anyway (so the
linear route is checked against the full invariant set). With `Byzantine = {C}` the byzantine
neighbourhood is `ByzNbhd = {B,C}` — on a line `C`'s *only* tally partner is `B` (the ring's
`{C,A}` edge is gone), so `RemoteEdges = {}` (pinned by `ASSUME`) and no tally edge is remote
from the byzantine node. The corrected rule holds on a linear route exactly as on the ring.
Bears on **R5** (linear runs the same protocol), **C8/C5** (`Atomicity`/`EdgeAtomicity` hold on a
linear route), **R20/R24** (`VoidSafety`).

### LinearSilent — R5/R31 closing-path delivery with a silent interior: NO VIOLATION (exhaustive) + both tiers witnessed

Config (companion of `SettlementDelivery`, reusing its `DPush`/`Pull` — not forked):
`Polylines = {<<A,B,C>>}`, `Byzantine = {}`, deadline quiescent, corrected rule. The payee `C` is
the **sole voter** (`Voters = {C}`, `CommitNeed = VoidNeed = 1`) — the deciding word on a payment
is the payee's acceptance — and `Crashed = {B}`: the **interior** node may go silent at any point
(the probes target promise-then-crash). `A` is the **remote party**: the payer beyond the
silence, the one R5 says must still hear the payee's word. `.cfg` checks `TypeInvariant`,
`Atomicity`, `EdgeAtomicity`, `VoidSafety` and `PayerStranded` under `DSpec`.

**A deviation from the ticket sketch, with its reason (recorded, not decided).** The ticket
proposed orienting `ResultEdges` "along the polyline **including** the closing payee→payer link
`C→A`". That is incompatible with witnessing the stranding the same ticket asks for: a direct
`C→A` push edge delivers the payee's word *straight* to the payer, so `A` would hear the outcome
regardless of whether the interior `B` is silent — the R31 stranding could never arise. R5 names
**two** delivery mechanisms for a line, and the direct `C→A` link conflates them; this config
separates them, one per tier:
- **"back along the route"** → `ResultEdges = {<<A,C>>, <<C,B>>, <<B,A>>}`. The payee `C`'s word
  travels `C→B→A` to reach the payer, **through** the interior `B` (`A→C` closes the cycle so
  promises circulate and `C` can complete). `A`'s *only* inbound push path is from `B` (pinned by
  `ASSUME`), so a silent `B` genuinely strands `A`. This is the no-help committed tier.
- **"directly through a contact point"** → the rescue variant puts `C` in `ContactPoints` with
  `AllowPull = TRUE`, so the stranded `A` pulls `C`'s merged copy *around* the silent `B`.

So the closing payee→payer path is modelled as a directional result flow back along the chain
(the `C→A` broadcast message path of `Settlement`'s `Peers` is the over-approximation the
directional model deliberately refines away), and the "directly through a contact point" half is
the contact-point pull. Both are R5 as written.

Result (TLC 2026-12-07, 4 workers, `-fpmem 0.5`, local-disk `-metadir`): **no violation,
exhaustive** — 2,957 states generated, 1,108 distinct, complete state graph depth 21, 0 left on
queue (the directional model with a sole voter is tiny; **no state constraint**, so this is a
true exhaustive verification, stronger than `LinearBasic`'s bounded run). The four safety
invariants and **`PayerStranded`** — R31's linear half sharpened to an invariant: *once `B` is
down without itself holding a deciding block, the payer `A` can never hold one* — hold over the
complete graph. (`PayerStranded`'s `~HoldsOutcome(B)` discriminator is sound by the same
whole-`held`-snapshot + `Byzantine = {}` argument as `DeliverSilentNoHelp`'s `RemoteStranded`,
written out in the module header; a reviewer should confirm that argument, since it is what makes
a *passing* invariant meaningful rather than vacuous.)

Reachability witnesses (each a `Probe*` violation from a scratch `.cfg` under `-simulate -depth
80`, found in well under a second — so the green verdict is not vacuous):

| Witness | Tier | Trace end state | Bearing |
|---|---|---|---|
| `ProbePayerStuck` violated (814 states, 98 traces) | no-help (`AllowPull = FALSE`, no contact point) | `decision[C] = commit`, `down = {B}`, `decision[A] = pending` and `~HoldsOutcome(A)` | **R31 linear half** / design.md § Contact points: the payee's word settles the near side while the payer, beyond the silent interior, stays pending — **loses nothing** (no false lock; `Finalize` is gated on `HoldsOutcome`) but never hears |
| `ProbePayerGetsOutcome` violated (628 states, 58 traces) | rescue (`ContactPoints = {C}`, `AllowPull = TRUE`) | final step `Pull(A)` from contact point `C`; `down = {B}`, `~HoldsOutcome(B)`, `HoldsOutcome(A)` | **R5 "directly through a contact point"**: `A` obtains the outcome around the silent `B` |
| `ProbePayerNeverOutcome` violated (8,724 states, 956 traces) | no-help, **circuit intact** | `HoldsOutcome(A)` (B relays the vote back before any crash) | **R5/R31 positive half**: with the circuit intact the payee's word *does* reach the payer back along the route — so the stranding is about the silence, not an unreachable result |

The silent-node case studied is deliberately the **interior** `B` (R31 is about an interior node
breaking the circuit). A silent payer or payee is a different case — the endpoints' differing
incentives are R5 prose, not a safety split — and is **out of scope** here, as the ticket
directs. `PromiseComplete` quantifies over all `Participants` regardless of route shape, so a
linear lift still needs every participant's `P` to commit (confirmed: in every witness `C`
reaches commit only on the complete promise set `{P_A, P_B, P_C}`).

Bearing on `docs/lift-model.md`: **R5** (both delivery mechanisms exhibited — back along the
route, and directly through a contact point), **R31** (the linear half confirmed as an invariant
and witnessed reachable), **R26** (the pulled block settles `A` regardless of who delivered it),
**C8/C5** (the four safety invariants hold exhaustively on the linear route). The **ticket's
`C→A`-in-`ResultEdges` sketch is noted as incompatible with witnessing the stranding** and is the
one place the model diverged from the ticket; the divergence is argued in `LinearSilent.tla`'s
header and is the thing to scrutinise on review. `docs/lift-model.md` is not edited.
