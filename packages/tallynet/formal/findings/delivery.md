# Delivery: what a party beyond a silent participant learns

**Question.** When one participant goes silent after promising, does the party on the far side of it
ever see the result? And does a referee that answers questions, or a participant with a published
contact point, fix that?

**Setup.**
- Ring of four, `A–B–C–D`. Voters are the near-side participants `A` and `B` (2 of 2 needed); one
  config adds a referee `R` (2 of 3 needed).
- `C` is the silent participant: it may crash at any point. The interesting case is a crash after it
  has promised. `D` is the remote party beyond it.
- Nobody double-signs (`Byzantine = {}`), no lost messages, corrected rule, no deadline (so no void
  and no refusal is possible). The runs are about delivery only.
- The result travels one way only around the ring, to the partner that gave value (R27). Two kinds of
  help are switched on per config: pulling a copy from a referee (R28), or pushing to and pulling
  from a participant's contact point (R32).
- Left out: retransmit loops, fairness ("always eventually"), double-signers, lost messages.

**Results.**

| Claim tested (plain words) | Result | How searched | Configs |
|---|---|---|---|
| No two parties lock opposite outcomes under one-way delivery (four safety invariants) | holds | complete | DeliverSilentNoHelp |
| Same, with referee pull or contact-point pull switched on | holds | bounded + simulation | DeliverSilentReferee, DeliverSilentContact |
| With no help, once `C` is down without the result, `D` can never get it (R31 as an invariant) | holds | complete | DeliverSilentNoHelp |
| The near side really settles commit while `D` stays pending | witness found | simulation | DeliverSilentNoHelp |
| With `C` up, the result does go all the way round to `D` | witness found | simulation | DeliverSilentNoHelp |
| Stranded `D` gets the result by pulling the referee's copy | witness found | simulation | DeliverSilentReferee |
| Stranded `D` gets the result by pulling a near-side contact point's copy | witness found | simulation | DeliverSilentContact |
| `D` *always* eventually gets the result when help exists | argued (not attempted) | — | — |

**Lift-model statements.**
- R26 — held: the pulled block settles `D` whoever delivered it.
- R27 — held as modelled: the one-way result flow is the model's input, not a finding.
- R28 — held: a referee's answer rescues the stranded party (reachable).
- R31 — held: "loses nothing but stays pending, unless a voter or a contact point reaches them";
  all three clauses shown.
- R32 — held: a contact point rescues; it is reached in both directions (pushed to, pulled from).
- C8 — held: the one-way delivery shape caused no split (no double-signer present).

**Caveats.**
- The rescues are "can happen" results only. "Will always happen" is a liveness claim that was not
  checked; it would also need the retransmit loop, which is not modelled.
- Only `DeliverSilentNoHelp` was searched completely. The two rescue configs were stopped at a depth
  cap (depth 20 and 23) plus random runs.
- The rescue configs check only the four safety invariants. That `D` can be rescued rests on the
  witness traces, not on any invariant in the committed `.cfg`.
- `RemoteStranded` is only meaningful because of an argued step: any message from `C` is a copy of
  what `C` holds, so if `C` holds no result, nothing it sent can carry one. That argument assumes no
  double-signers; it lives in the module header, not in a run.
- A bare referee has no way to receive anything in this model unless it is also a contact point, so
  `DeliverSilentReferee` makes `R` a contact point. What that config tests is the referee *answering*,
  not how it was fed. The body calls this a modelling decision still to review.
- The witness traces come from scratch `.cfg` files that are not in the repo.
- Silence before promising is not covered here (nothing settles then; that case is `CorrectedCrash`).

## Configurations

  The 13.47 **delivery-tier configs** run a different spec: `SettlementDelivery.tla` extends
  `Settlement` with a **directional, tiered** delivery model — `DPush` sends only along the
  directed `ResultEdges` (lift-model R27, the self-interest direction) and to published
  `ContactPoints` (R32), and `Pull` fetches a referee's or contact point's merged copy (R28/R32);
  `DSpec`/`DNext` swap `DPush` for the broadcast `Push` and add `Pull`. Three new constants
  (`ResultEdges`, `ContactPoints`, `AllowPull`) live in the new module so **no existing config
  changes**; `Settlement.tla` gains only the `HoldsOutcome(n)` observer (R26). All three configs:
  ring `A–B–C–D` oriented `A→B→C→D→A`, interior `C` may crash, `Byzantine = {}`, corrected rule,
  deadline quiescent (see below):
  - `DeliverSilentNoHelp` — push tier only (`AllowPull = FALSE`, no contact points): the silent
    `C` strands `D`; `RemoteStranded` (R31 as an invariant) holds **exhaustively**.
  - `DeliverSilentReferee` — pull on, referee voter `R` (also its published contact point):
    stranded `D` reaches the outcome by pulling `R` (bounded).
  - `DeliverSilentContact` — pull on, near-side voter `A` is a contact point, no referee:
    stranded `D` reaches the outcome by pulling `A` (bounded).

---

*The sections below are the detailed records written with each run.*

## 13.47 delivery tiers (R26–R32) — what a party beyond a silent participant sees

Everything above lets any node push to any peer (`Push` over `Peers`) — a sound
over-approximation for the safety invariants, but one that cannot model a silent node breaking
the propagation circuit. This section models `docs/lift-model.md` **§ Spreading the result**'s
three delivery tiers as they actually differ, and answers **R31**: *what does a party beyond a
silent participant learn, with and without a referee or a contact point?*

The three tiers, in plain words (R26: the signature block proves itself, so it is usable no
matter who delivered it):

- **Bound to propagate (R27, self-interest).** Each party records the result on the tally where
  it *receives* value, which discloses the block to the partner that gave it value — so the
  result flows **one direction** around the chain. Modelled as `DPush` over the directed
  `ResultEdges`.
- **Obliged to answer (R28, role).** An honest third-party voter (referee) answers anyone on the
  lift who asks. Modelled as `Pull` — a node unions in an answerer's merged copy, mirroring
  `fetchOutcome`/`serveRecord` (design.md § Record availability; union merge is idempotent, so a
  pull is always safe — the model's `Pull` is a guarded no-op on a copy already held).
- **May answer (R32, contact point).** A member that published a reachable address can be pushed
  to *and* pulled from by any record holder. Modelled as `ContactPoints` appearing both in
  `DPushTargets` and in `Pull`'s answerer set.

Setup shared by the three configs: ring `A–B–C–D`, `ResultEdges` the orientation
`A→B→C→D→A` (R27's "to the partner that gave it value": value flowed `D→C→B→A→D`, so each party
pushes the result one step the other way — documented in each module; with this orientation the
only node that ever sends to `D` is `C`, pinned by a startup `ASSUME`). `Crashed = {C}` — the
**silent participant**, free to crash at any point; the probes target the ordering where it
crashes **after promising** (silent = promised, then stopped pushing and answering; a crash
*before* promising leaves the promise set incomplete and nothing settles — `CorrectedCrash`'s
already-covered case). `D` is the **remote party** beyond the silence. Voters sit on the near
side (`{A, B}`, strict majority 2 — plus referee `R` in the referee config, majority 2 of 3) so
a deciding majority genuinely forms while `D` is cut off. `Byzantine = {}`,
`AllowVoteEquiv = FALSE`, corrected rule, deadline quiescent: no refusal or void exists, so the
findings are about delivery, not splits. All three `.cfg`s check the four safety invariants
under `DSpec`; all were clean (`DeliverSilentNoHelp` **exhaustive** — the directional model is
tiny next to the broadcast one — the other two bounded; TLC 2026-12-07, 4 workers,
`-fpmem 0.5`, local-disk `-metadir`).

| Config | Help available | What remote `D` sees | Verdict |
|---|---|---|---|
| `DeliverSilentNoHelp` | none (`AllowPull = FALSE`, no contact points) | **nothing** — stuck pending, no loss | no violation, **exhaustive** (77,819 generated / 22,580 distinct, depth 34, 2 s) incl. `RemoteStranded` |
| `DeliverSilentReferee` | referee `R` answers (R28; `R` also a published contact point — see below) | reaches the outcome by **pulling `R`** | no violation, bounded (BFS 120.5 M / 24.3 M distinct, frontier depth 20, 9 min; simulate 29.4 M states / 717 K traces, 4 min) |
| `DeliverSilentContact` | near-side voter `A` published a contact point (R32) | reaches the outcome by **pulling `A`** | no violation, bounded (BFS 113.4 M / 20.2 M distinct, frontier depth 23, 9 min; simulate 30.6 M / 1.26 M traces, 4 min) |

Reachability witnesses (`Probe*` violations from scratch `.cfg`s under `-simulate -depth 100`,
each found in under a second — so no verdict above is vacuous):

- **`DeliverSilentNoHelp` / `ProbeRemoteStuck` — R31 confirmed.** The 31-step trace: all four
  promise; `C` relays its promise to `D` (so `P_C` travels `C→D→A→B` and the near side can
  complete), then **crashes**; `A` and `B` vote commit; `B` assembles the majority and
  **finalises commit** — while `decision[D] = "pending"` and `D` holds no deciding block. The
  silent node broke the circuit; the party beyond it **loses nothing but stays pending** —
  never a wrong lock, since `Finalize` is gated on holding a deciding block. Sharpened to the
  invariant `RemoteStranded` — once `C` is down without itself holding a deciding block, `D`
  can never hold one — which held over the **complete** state graph. (Soundness of the
  `~HoldsOutcome(C)` discriminator: every message to `D` is a snapshot of `C`'s held set, and a
  held set containing a deciding vote pair always contains the complete promise set, because
  votes only exist after their voter saw it and messages carry whole held sets; argued in the
  module, leaning on whole-`held` snapshots and `Byzantine = {}`.)
  `ProbeNearSettles` (commit really settles) and `ProbeRemoteNeverOutcome` (violated only by a
  circuit-**intact** run: keep `C` up and the result does go all the way around to `D` — R31's
  positive half) both witnessed.
- **`DeliverSilentReferee` / `ProbeRemoteGetsOutcome` — R28 confirmed.** The 37-step trace: `C`
  promises, pushes its promise to `D`, crashes with `held[C] = {P_C}` (no outcome — so nothing
  `C` ever sent can contain one); promises and votes reach `R` by push; `A` even assembles its
  own majority by pulling `R` (its neighbour `B` could only push toward the dead `C` and to `R`)
  and finalises commit; the final step is **`Pull(D)`** — the stranded `D` unions in `R`'s
  merged copy and now holds the deciding block (`HoldsOutcome(D)`), usable no matter who
  delivered it (R26). A referee answering reaches a party the self-interest path stranded.
- **`DeliverSilentContact` / `ProbeRemoteGetsOutcome` — R32 confirmed.** The 29-step trace: `C`
  crashes after promising (held copy still pending); `B`'s votes reach contact point `A` by the
  R32 **courtesy push** (`DPushTargets(B) = {C, A}`), `B` finalises commit; the final step is
  again **`Pull(D)`** from `A`. A published contact point routes around the silent node in both
  directions — pushed to by the near side, pulled from by the stranded side — matching
  design.md § Contact points ("for the single-non-cooperating-member guarantee … the originator
  and every voter must publish a contact point").

**A modelling decision to review** (recorded, not decided): the tiered model gives a bare
referee **no inbound channel** — `DPush` deliberately excludes referees (unlike `Settlement`'s
`Peers`, which reaches them automatically) and `Pull` only reads *from* answerers — so a
referee outside `ContactPoints` would hold nothing forever and could neither vote nor serve.
design.md resolves this: a voter-only referee rides no tally link and is reached at its
published address, and *every voter must publish a contact point*. `DeliverSilentReferee`
therefore puts `R` in `ContactPoints`; the R28 tier it tests is the **answer** (the pull from
the referee), the contact point is only how the referee was fed. The tier-3 config differs by
whose copy answers: a near-side *participant's* (R32 courtesy), with no referee at all.

**Scope limit.** These are **reachability** results: the rescued outcomes are witnessed
reachable, and `RemoteStranded` shows the no-help case can never be rescued. The
*always-eventually* strengthening — "the remote party **always** eventually obtains the outcome
under fairness" — is liveness: it belongs with the 13.46 discipline (tiny, constraint-free
exhaustive graphs) and would also need the recovery-loop retransmit driver (`onRecoveryTick`,
design.md § Record availability) that this model does not include. Not attempted here.

Bearing on `docs/lift-model.md`: **R26** (the block settles `D` regardless of deliverer — the
rescued traces end at `HoldsOutcome(D)` with `Finalize(D)` enabled), **R27** (the one-direction
flow is the modelled `ResultEdges`), **R28** (referee answer rescues), **R31** (**confirmed
exactly as written**: the stranded party "loses nothing but stays pending, unless a voter or a
contact point reaches them" — all three clauses exhibited), **R32** + design.md § Contact
points (contact point rescues; bidirectional reach exercised). The four safety invariants held
throughout — the directional restriction introduced no split (C8 unthreatened by delivery
shape, as expected with no byzantine node).
