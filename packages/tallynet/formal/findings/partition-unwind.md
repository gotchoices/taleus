# The partition unwind: a release-triggered reversal under the final ranking (13.64)

**Question.** Take the leading mix under the final ranking with the three 13.6335 switches armed
(`GiveCommittedBlocksRelease`, `ChitCarriesProof`, `PayeeNeverReleases`) and add ONE rule: *when the tally one
step toward the payer is released or already reversed, this tally may be reversed too* — a release-triggered
recovery chit that unwinds the half-done payment back toward the payee, making each reversed tally's giver
whole. The intent: a late message then costs a **failed sale**, never a lost unit. Measured: (1) does this
actually reclassify R-final's permanent late-message short, and does the claim survive longer routes, faults,
cheats, the ring and the kept duties? (2) When is each side's value final, and what does the payer's
confirmation — armed as an L2b information-only ship signal — buy the payee? (3) Overlift. Plus three design
variants: two argued on paper (a two-signed reversal; a payer-signed release-request) and one measured
(shipping on the payee's own commit instead of the confirmation).

**Setup.**
- The model: `Local.tla` § 13.64. The switch `ReleaseTriggeredReversal` (default FALSE — byte identity with it
  off is the regression, twice exact, see Results). The action `ReverseOnRelease`: **either honest live
  endpoint** of an un-reversed tally whose RIdx−1 predecessor is released or reversed may set `recov[e]` —
  **one signature**, the `AttachRecovery` precedent (the giver is the party made whole, but a dark giver must
  not stall the wave). It writes the SAME `recov` variable as the double-vote recovery but under a SEPARATE
  licence; the two waves compose idempotently on `~recov[e]` and nothing reads which wave set the bit.
- Finality: `ReverseCanFormL` gained a second, **conservative** arm — a reverse can still form on `e` while ANY
  payer-side tally (`RIdx(u) < RIdx(e)`, not just the immediate predecessor) is released, reversed, or not yet
  committed. The soundness argument (transitivity of the wave; the immediate-prev-only form is UNSOUND) is at
  the definition and was verified by the model ticket's review; its tightness is model-checked by
  `FinalValueStableL` on the complete searches.
- Geometry pin: the payer's give has no RIdx−1 predecessor on either route shape, so it is never
  reverse-triggered — **a payer-side release stays final** (`PayerGiveNeverTriggeredL`,
  `PayerGiveReverseOnlyByProofL`).
- Rest laws: `FallbackContainmentA` cannot be used here (see Caveats); the study's laws are
  `UnwindContainmentA` (at `AllDealtL` with the wave at rest, no live honest non-payee short),
  `ProbeValueAllNoneA` (once any release exists, the wave at rest leaves NO tally value-live — all-or-none),
  and `NeverStuckShortUnwindRestA` (at `AllDealtL`, without waiting for the wave, every live honest non-payee
  is at its floor or can fix itself alone — `CanFixAloneUnwindL`: the victim is the giver of the triggered
  tally and one own signature cures it).
- Carriers: honest 3-party (`LocalMix3HonestUnwind`, + the conf leg `scratch-LocalMix3HonestUnwindConf`),
  honest 4-party with unwind + conf both armed (`LocalMix4HonestUnwind` + three 4-party witness scratches),
  byzantine 3-party with BOTH waves live (`LocalMix3Unwind`), dark relay (`LocalMix3SilentUnwind`), crashed
  payer with the conf armed (`scratch-LocalMix3UnwindConfLost`), overlift with lift2 armed
  (`scratch-LocalMix3UnwindOverlift{Raw,Val}`), the kept-duties leg over a `TNextU` wrapper
  (`scratch-LocalMixTimelyUnwind{,Wave}`; restriction-only soundness, the 13.606 `TNextR` precedent), and the
  4-ring with a byzantine originator (`LocalRingMix4Unwind` + the wrap witness).
- Search strength: the two 3-party mains are **complete searches** (proofs at that size); every larger "holds"
  leg is 1–2 × 9-minute checkpointed BFS chunks plus a 240 s `-simulate` pass (depth 60); 3-party/small-module
  witnesses are minimal BFS counterexamples; the three 4-party violations were found by simulation (BFS cut at
  ~depth 17 before reaching them). Runs TLC, December 2026; every leg came out exactly as its config header
  predicted.

**Results.**

| Claim tested (plain words) | Result | How searched | Configs |
|---|---|---|---|
| Honest 3-party, unwind armed: full holding set incl. all-or-none value (`ProbeValueAllNoneA`), unwind containment, the self-fix stuck-short test, the payer-side pins, `FinalValueStableL` | holds | **complete** (15,203,541 distinct, depth 35, ~43 min) | LocalMix3HonestUnwind |
| **The reclassification**: R-final's permanent late-message loss becomes a self-fixable transient — the victim is the GIVER of the triggered tally, one own signature cures it (`NeverStuckShortUnwindRestA` green in the complete above); the old `FallbackContainmentA` still fires, on the pre-wave transient (its conditioner cannot survive the cure — see Caveats) | holds / fails — expected | complete / witness (BFS, depth 13) | LocalMix3HonestUnwind, scratch-LocalMix3UnwindFbContain |
| The pure release-triggered chain really runs end to end — the wave reaches the payee's receive with no double-vote proof anywhere (doubles as the spiteful-relay witness: the relay that releases instead of committing kills the sale and ends even) | witness found (depth 7, 1 s) | witness (BFS) | scratch-LocalMix3UnwindWave |
| Reversing a still-pending tally is legal and value-inert; a late commit landing on a reversed tally stays value-dead | witness found ×2 (depths 8, 14) | witness (BFS) | scratch-LocalMix3UnwindRevPending, scratch-LocalMix3UnwindCommitOnRev |
| **3-party ship gate**: once the payer's confirmation is signed the payee's receive is never reversed (`ConfShieldsPayeeEdgeL`, `ProbeNoShipReversalL`); `ConfirmIsNotGlobalProof` POSITIVE — at 3 parties the confirmation IS effectively a global proof; full conf safety set green | holds | **complete** (11,503,613 distinct, depth 35, ~16 min) | scratch-LocalMix3HonestUnwindConf |
| 4-party honest frontier, unwind AND the L2b conf layer both armed — full holding set incl. the two least-certain members (`SettledNoHonestShortL`, `VoidEndEvenL`) | holds as far as searched | bounded (2 × 9 min: 9.78 M distinct, depth 17, queue 6.02 M) + simulation (4.02 M states / 42.2 k traces) | LocalMix4HonestUnwind |
| **HEADLINE 1 — the mid-route-release hole**: at ≥ 4 parties the whole payment does NOT unwind — a relay releases its receive at deadline while the payer-side tally is already committed-clean; the wave runs only payee-ward of the break; rest A = −1, B = +1: the payer has paid, its neighbour keeps the unit, the sale failed | **fails — expected** (held complete at 3) | witness (simulation, trace depth 27; BFS cut at depth 17 / 13.29 M without reaching it) | scratch-LocalMix4UnwindValueMoves |
| **HEADLINE 2 — the ship gate breaks at ≥ 4**: the payee ships on the delivered confirmation and its receive is reversed anyway — the chain seeds BELOW the confirmed payer give (the key counter-finding against the payer-confirmation ship gate on longer routes) | **fails — expected** (held complete at 3) | witness (simulation, trace depth 36) | scratch-LocalMix4UnwindShipLoss |
| The confirmation is a global proof at 3 parties but NOT at 4: `ConfirmIsNotGlobalProof` violated — conf stands while a released chit sits elsewhere on the route | fails at 4 — expected (positive at 3, complete) | witness (simulation, trace depth 44; BFS cut depth 17 / 13.2 M) | scratch-LocalMix4UnwindConfNotProof |
| Byzantine 3-party, BOTH waves live on one carrier: holding set incl. `NeverStuckShortUnwindRestA` (**13.603's permanent byzantine rest-short becomes self-fixable**: the victim's receive is released, so its give is triggered — one own signature), the payer-side pins beside a live double-vote wave, `RecoveredEvenA` | holds as far as searched | bounded (2 × 9 min: 14.70 M distinct, depth 14) + simulation (4.33 M states / 44.8 k traces) | LocalMix3Unwind |
| A reverse and a release share ONE tally with both waves armed: `recov[e]` is one idempotent bit, value reads none once (`UnitRangeA` / `OneUnitFloorL` green alongside) | witness found (depth 8, 5 s) | witness (BFS) | scratch-LocalMix3UnwindRevOnReleased |
| Dark relay: the wave never stalls past a dark giver (either endpoint may attach), so only the dark party itself can end short around the crash — the C4 accepted-risk outage, the containment principle | holds as far as searched | bounded (5.21 M distinct, depth 20) + simulation (5.66 M states / 237.8 k traces) | LocalMix3SilentUnwind |
| **Confirmation lost**: the payer signs the confirmation and crashes before any push — the payee (shipping on `SeenConfL`, never on god's-eye `conf`) waits forever. Locked, not short: every balance at its Intended, the goods wait on the payer's return or an out-of-band copy. A liveness row, not a safety one | witness found (depth 13, 4 s) | witness (BFS) | scratch-LocalMix3UnwindConfLost |
| **Overlift, value**: under R-final + unwind there is no reassert licence to re-take freed room — recovery-weighted reservation never exceeds `BoundL` and raw never exceeds `BoundL + 1` (`ProbeNoOverliftRecovL`, `OverliftCeilingL`), lift2 armed | holds as far as searched | bounded (11.15 M distinct, depth 21) + simulation (14.27 M states / 415.5 k traces) | scratch-LocalMix3UnwindOverliftVal |
| **Overlift, raw metric**: the 13.606 accounting artifact is now reachable with NO cheat — the wave reverses a pending-promised tally, lift2 reuses the room, a late commit re-lands the orig: raw `ReservedL = BoundL + 1` while the re-landed orig is value-dead | fails — expected (witness, depth 15, 14 s) | witness (BFS) | scratch-LocalMix3UnwindOverliftRaw |
| The withhold-then-reveal confirmation schedule gains nothing: under L2b the confirmation licenses no action (information only), so conf is value-inert | holds | **argued** from `ConvergesMixL` (value is a function of the fact set and conf enters no value path) — no extra run | — |
| **Kept duties (timely leg)**: the whole holding set green — commits beat every release deadline so no value-live release exists; the payee ships on the confirmation and is never unwound; the one-step `NeverStuckShortMixA` stays POSITIVE (the 13.6335 carry green, unharmed by the wave) | holds as far as searched | bounded (4.72 M distinct, depth 17) + simulation (3.00 M states / 24.0 k traces) over `TSpecU` | scratch-LocalMixTimelyUnwind |
| The wave is NOT structurally dead in duty space (finding 5 — the build-phase deadness expectation was wrong): a VOID tally may be released past its deadline inside the duties, and the wave fires over it — everything it touches is value-dead | witness found (`RecovInertL` violated, depth 12, 19 s) | witness (BFS) | scratch-LocalMixTimelyUnwindWave |
| **Ring, byzantine originator**: the wrap edge changes nothing — the payer's give still has no RIdx−1 predecessor (the payer-side pin holds on the ring too) and the wave traverses the wrap exactly as a route edge; ring rest claims `UnwindContainmentA` + `RecoveredEvenA` | holds as far as searched / witness found (depth 5, 1 s) | bounded (2 × 9 min: 9.17 M distinct, depth 13) + simulation / witness (BFS) | LocalRingMix4Unwind, scratch-LocalRingMix4UnwindWrap |
| **Variant (c), measured — ship on the payee's OWN commit** instead of the confirmation: violated even at 3 parties — the payee's receive is reversed AFTER the payee decided (its own vote proves nothing about any payer-side tally); contrast the conf gate, which held COMPLETE at 3 | fails — expected (witness, depth 14, 5 s) | witness (BFS) | scratch-LocalMix3UnwindShipOwnCommit |
| Switched off, the pre-existing model is byte-identical | holds — exactly 6,099,717 / 893,658 / depth 30 and exactly 45,566,435 / 4,977,717 / depth 33 (the latter re-confirmed after the carrier modules gained their 13.64 selection constants) | complete | LocalDirectOff, scratch-LocalMix3NoRelFinal |

**How it fails** — the two headline traces. Both 4-party, route A→B→C→D (payer A, payee D), found by
`-simulate`, so the traces are random walks, not minimal; each ends in the state the invariant forbids.
`rel` is the per-tally chit log, `recov[e]` = reversed by a wave, `edge`/`decision` the committed view,
`conf` the payer's confirmation.

- *HEADLINE 1 — the mid-route strand (`scratch-LocalMix4UnwindValueMoves`, `ProbeValueAllNoneA` violated,
  depth 27).* Action tail: `… VoteL(D) → TickL → SignRelease(C) → FinalizeL(D) → ReverseOnRelease(C) →
  FinalizeL(C) → FinalizeL(B)`. Releases have no wave order, so relay C releases its receive `{B,C}` at its
  deadline while `{A,B}` is ALREADY committed-clean (the payee's vote reached A over the closing link; C never
  saw it; `GiveCommittedBlocksRelease` does not bite because C's own give `{C,D}` is still pending). The
  trigger chain then runs only payee-ward of the break:

  ```
  rel   = {A,B}: orig(B)   {B,C}: release(C)   {C,D}: orig(D)
  recov = {A,B}: FALSE     {B,C}: FALSE        {C,D}: TRUE
  edge  = commit everywhere;  conf = FALSE
  ```

  `{C,D}` reversed, `{B,C}` released, `{A,B}` committed-clean and UNREACHABLE by the wave (its predecessor
  sits below the break). Rest balances A = −1, B = +1, C = 0, D = 0 — **the payer has paid, its neighbour
  keeps the unit, the sale failed.** `UnwindContainmentA` still passes (A's Intended IS −1 — the payer meant
  to pay), so the failure is a failed sale the payer financed, not an uncontained short. At 3 parties this
  cannot happen: with the payee barred from releasing, the payer's give is the only releasable tally, so every
  chain starts at the bottom and all-or-none held through a complete search.

- *HEADLINE 2 — shipped, then unwound (`scratch-LocalMix4UnwindShipLoss`, `ProbeNoShipReversalL` violated,
  depth 36).* Action tail: `… VoteL(D) → SignRelease(C) → … → ReverseOnRelease(D) → … → SignConfirm →
  FinalizeL(A) → PushConfL(A) → PushConfL(A) → DeliverL → DeliverConfL`. The same hole, now below the
  confirmed give: the confirmation proves only the PAYER's own `{A,B}` committed-clean forever; the deadline
  release on `{B,C}` seeds the chain above it, and the payee's receive `{C,D}` is reversed — then the
  confirmation is delivered:

  ```
  rel   = {A,B}: orig(B)   {B,C}: release(C)   {C,D}: orig(D)
  recov = {A,B}: FALSE     {B,C}: FALSE        {C,D}: TRUE
  edge  = commit everywhere;  decision = commit everywhere;  conf = TRUE (delivered to D)
  ```

  The payee that treats the payer's confirmation as "my money is final" ships against a receive the wave can
  still take back. On the 3-party route the identical statement held through a complete search — the
  confirmation really is a proof there, because the tally it attests is the route's only releasable one.

**Finality (who can act when, in plain words).**
- **Payer side: final at the release.** The payer's give has no predecessor toward the payer, so it is never
  reverse-triggered (`PayerGiveNeverTriggeredL`, complete at 3, green on every carrier incl. the ring); only a
  proven double vote can ever reverse it (`PayerGiveReverseOnlyByProofL`). A payer-side release is R-final
  exactly as before the unwind.
- **Payee side: final when every payer-side tally is committed-clean.** `ReverseCanFormL`'s second arm
  withholds finality from `e` while ANY tally with a lower RIdx is released, reversed, or not yet committed —
  deliberately conservative (quantifying only over the immediate predecessor would be unsound: a
  committed-clean neighbour whose own predecessor is released can still be reversed, then trigger `e`). Once
  every payer-side tally is committed-clean, no release can ever land on any of them (commits are permanent,
  the carried release is excluded by ASSUME) and no wave can start — the payee's value is final.
  `FinalValueStableL` green on both complete searches is the tightness check.
- **Where the confirmation sits relative to that.** `SignConfirm` reads only the payer's own give. At
  3 parties the payer's give IS the payee's entire payer side, so the confirmation's arrival coincides with
  payee-side finality — `ConfirmIsNotGlobalProof` POSITIVE through a complete search; the confirmation is a
  true ship signal there. At ≥ 4 parties the payee's payer side contains tallies the confirmation never
  looked at, so the confirmation can arrive strictly BEFORE finality — HEADLINE 2 is that gap realized. What
  the confirmation buys is exactly the 3-party case and exactly nothing more.
- Variant (c), measured, calibrates the floor: the payee's own commit decision is a strictly weaker ship
  signal — it breaks already at 3 parties (witness, depth 14), because the payee's vote proves nothing about
  any payer-side tally. The ordering is: own commit < confirmation (= proof at 3, not at ≥ 4) <
  all-payer-side-committed-clean (= the finality arm, sound at any length).

**The two expensive variants — argued, not built.** Both add safety-class machinery: a second signature or a
new fact that makes a release or a reverse final against a later fact. Per the ground rule these are profiled,
not recommended. The **measured** form of two-signed, needs-a-human machinery — the two-signed `stall` fact
with a higher-security-key override — is the remit of 13.65 (`tallynet-formal-human-stall`), which depends on
this study; nothing here pre-empts it.

- *(a) The two-signed reversal.* `ReverseOnRelease` as built is one-signed by either honest endpoint. The
  variant: both endpoints co-sign each reversal, the secession precedent (§ Model D of
  [untested-ideas](untested-ideas.md): a two-signed mutual supersession is **final** — monotone, consensual,
  with no reassert licence at all, nothing exists to re-open it). What it buys: no one-sided write ever lands
  on a shared tally, and the reversal becomes finality-by-agreement — robust against any future ranking
  change, because both parties signed the outcome rather than one party invoking a licence. What it costs is
  exactly what Model D measured: **liveness hostage to the partner.** The one-signed form is load-bearing in
  two measured greens — the dark-relay leg holds because *either* endpoint may attach (a dark giver never
  stalls the wave past itself), and `NeverStuckShortUnwindRestA` holds because the victim cures itself with
  its OWN one signature. Under the two-signed form both die: a dark or refusing partner leaves the other
  short, holding attributable signatures but no protocol cure — the human case. (Model D's unanimity row is
  the same shape: a partner may refuse, the refusal costs the refuser nothing and leaves no signed proof,
  C9.) The vocabulary it needs: a two-signed `reverse` record — a fact carrying BOTH endpoints' signatures,
  the Model D supersession-record shape — which vocabulary 0 does not have (its facts are single-signer; see
  the gaps list below).
- *(b) The payer's signed release-request.* Both headline failures share one mechanism: **releases have no
  wave order** — any receiver may release its own receive at its deadline, independently, so a mid-route
  release can open a break above a committed-clean tally. The variant: a release is honoured only when backed
  by a `release-request` fact signed by the payer, so every unwind seeds at the payer's give. The argument
  for it is the 3-party proof itself: everything that held COMPLETE at 3 held because "the payer's give is
  the only releasable tally, so every chain starts at the bottom" — the release-request generalizes exactly
  that geometry to any route length, which would close the mid-route hole and the ship-gate break by
  construction (the confirmation would again attest the only possible seed). The cost: **a relay can no
  longer shed its exposure on its own clock.** The release exists so a party whose partner went dark is not
  locked forever; gating it on the payer's signature means a silent payer leaves every relay locked past its
  deadline, with nothing attributable (C9 — a dark payer and a refusing payer leave the identical record:
  no request). The late-commit loss does not come back, but the stall does — and a stall that only the payer
  can end is, past any bound a relay will tolerate, the human case again. Safety also needs one new rank
  fact: the requested release must stay final against the late commit it races (the same R-final rank as
  today, now keyed to the request), or the repair questions re-open. Vocabulary: a new `release-request`
  fact (signed by the payer, lift-scoped) plus a cross-reference from each `release(e)` licence to it.
- Both variants converge on the same endpoint from opposite directions: (a) buys consensual finality and
  pays in stalls when a partner withholds; (b) buys single-seed unwind geometry and pays in stalls when the
  payer withholds. In each case the stall's resolution is out of band — which is why the measured follow-up
  (13.65) models the stall + human override explicitly rather than hiding it inside a reversal or release
  licence.

**The profile: R-final vs R-repair vs the partition unwind.** One row per question. The first two columns
restate [leading-mix.md](leading-mix.md) (its § Final vs repair table and the 13.6335 audit re-check); the
third column is this study. Strengths as marked there and in Results; report, do not decide.

| Question | R-final | R-repair | R-final + partition unwind |
|---|---|---|---|
| **Who bears a late commit, and how much** | The relay whose receive released before the late commit arrived: short ONE unit, **permanent** — no licence can ever fix it (witnessed at 3 and 4; survives the 13.6335 switches via the deadline arm) | Nobody permanently: the reassert repairs the loss (complete at 3 honest). Residue: the in-flight window (short at a rest, fix in transit) and the C4 outage loss (a crashed receiver cannot reassert) | At 3 parties nobody, provably: all-or-none — the sale fails, every giver made whole (complete). The pre-wave short is a self-fixable transient (one own signature), byzantine carrier included. At ≥ 4 the mid-route hole: **the payer bears it** — it has paid (−1) for a dead sale and its neighbour holds the unit (+1); one unit, at the payer's own tally, same walk-away size (witness, sim depth 27) |
| **When is each side final** | Immediately: a released none and a ratified commit are both final at signing — which is exactly WHY the loss is permanent (finality and repairability trade off, A21) | A released none is provisional while a commit proof can exist — unbounded in steps on free schedules, duty-bounded (but still open) under kept duties | **Payer side: final at the release** (its give is never wave-triggered — the geometry pin). **Payee side: final when every payer-side tally is committed-clean** (the conservative finality arm). The confirmation marks that point at 3 parties (complete) and does NOT at ≥ 4 (witness) |
| **What needs humans** | The permanent short itself — the victim holds proof and has no protocol recourse | The C4 outage (crashed receiver cannot reassert); the byzantine unfixable rest is OPEN (not witnessed, bounded) | The ≥ 4 failed sale (payer paid, no goods — refund is out of band); the ≥ 4 ship loss (goods gone, receive reversed); the lost confirmation (payee's goods locked until the payer returns — stuck, not short, witness depth 13). Both argued variants trade their own gap for a stall that ends with a human — measured in 13.65, not here |
| **What a cheat can do** | At most walk-away: the withholder's +1 collapses against a live payee; the double-signer forfeits once gossip assembles the proof — but the byzantine rest-short victim waits on gossip, short meanwhile | The timed revive (withhold the commit, let the release land, surface late) — within walk-away, attributable receiver-signed evidence | Both waves compose safely on one carrier (bounded + sim: `UnitRangeA`, `RecoveredEvenA`, the pins). **13.603's byzantine rest-short becomes self-fixable** — the victim no longer waits on gossip (bounded + sim). A spiteful relay that releases instead of committing kills the sale and gains nothing (ends even — witness). The ≥ 4 mid-route release is also available deliberately, at no cost to the releaser: it burns the payer's unit into its neighbour's hands (one unit, direct-partner adjacency) |
| **Overlift** | None — no licence re-takes freed room | **Real `BoundL + 1`**: the reassert road carries value past the bound (witness); ceiling holds; borne by the honest giver whose freed capacity was re-lent | **Value overlift zero**: no reassert licence exists; recovery-weighted reservation ≤ `BoundL`, raw ≤ `BoundL + 1` (bounded + sim). The raw metric's break is the 13.606 accounting artifact only, now reachable honestly (witness, depth 15) — value-dead. Conf is value-inert under L2b (argued from `ConvergesMixL`), so withhold-then-reveal of the confirmation gains nothing |

**The design as a rule set (vocabulary 0 of `../docs/lift-rules.md`).** The measured design is the leading
candidate's rule set (its § The leading candidate) plus one disjunct in the reverse licence and one
information-only fact:

```yaml
facts: [promise, vote, release, reverse, confirm]
licences:
  reverse(e):
    by: either(e)                       # ONE signature — variant (a) would demand both
    requires: or(holds(giver(e), double(payee, vote)),       # the recovery arm, as A3
                 state(prev(e)) in {released, reversed})     # the 13.64 release-trigger arm
  confirm:
    by: payer
    requires: and(state(give(payer)) = committed, no release on give(payer))
    # reads ONLY the payer's own give — which is why it is a proof at 3 parties and not at 4
rank:
  - if: present(reverse(e)), then: none          # reverse stays the top rank
  - …the R-final rank otherwise (a release is final above a late commit)
# the ship gate is node policy, not a rule: the payee ships on holds(payee, confirm)
```

Missing vocabulary (reported here; `docs/lift-rules.md` is developer-owned and was not edited):
- `prev(e)` — already listed in `lift-rules.md` § Gaps item 6.
- `state(prev(e)) in {released, reversed}` reads a neighbouring tally's chit log — a tally-state term over
  the shared record, same family as `prev(e)`.
- From variant (a): a **two-signed `reverse`** — a fact carrying both endpoints' signatures on one record
  (the Model D supersession-record shape); vocabulary 0 facts are single-signer.
- From variant (b): a **`release-request`** fact (payer-signed, lift-scoped) plus a cross-reference from each
  `release(e)` licence to it.

**Lift-model statements this bears on** (ids as `docs/lift-model.md` defines them; needed doc changes are
reported here, nothing developer-owned was edited).
- **A21 (harm repairable).** At 3 parties the unwind restores it for schedule-caused loss without the repair
  ranking's overlift: the permanent short is reclassified as a self-fixable transient (complete). At ≥ 4 the
  harm moves rather than vanishes — the payer's paid-for-nothing unit is "repaired" only in the sense that no
  tally is left half-done; the sale's failure is not repairable in-protocol.
- **C3/C4 (harm falls on direct partners, at accepted risk).** Held in every witness: the ≥ 4 hole lands the
  −1 at the payer's own tally with its direct partner; the dark-relay loss stays at the dark party's seat.
- **C5 (no propagation past a direct partner).** `UnwindContainmentA` green on every carrier searched,
  byzantine and ring included; the wave itself only ever zeroes tallies (value-inert on pending/void, makes
  givers whole on committed).
- **C11 (clocks need not agree).** The unwind is R-final's answer sharpened: the released-then-committed race
  now triggers a wave instead of stranding a relay — but the mid-route form of the same race is the ≥ 4 hole.
- **A20 (attributability).** Unchanged: releases receiver-signed, reversals under a licence either party can
  verify from the shared record; the mid-route release that burns the payer is fully attributable — and fully
  legal, which is the point to weigh.

**Caveats — read before citing a green.**
- **Complete searches exist only at 3 parties and for byte identity**: `LocalMix3HonestUnwind` (15.2 M
  distinct, depth 35), `scratch-LocalMix3HonestUnwindConf` (11.5 M, depth 35), `LocalDirectOff` and
  `scratch-LocalMix3NoRelFinal` (exact counts, twice each across the two sessions). Every other "holds" is a
  9-minute (or 2 × 9-minute) checkpointed BFS time-cut plus a 240 s simulation pass — evidence, not proof;
  the bounded state counts are timeout snapshots, not comparable across configs. The 3-party and small-module
  witnesses are minimal BFS counterexamples (reachability proofs); **the three 4-party violations were found
  by simulation** (the counterexamples sit deeper than BFS reaches in 9 minutes at that size), so those traces
  are real but not minimal.
- **BFS generated/distinct counts carry small run-to-run variance** under `-workers 4`; treat the table's
  numbers as representative figures. Verdicts and counterexample depths are exact and were independently
  reproduced by the runs ticket's review.
- **`FallbackContainmentA` cannot be used under the unwind** — its `RecovQuietA` conditioner is FALSE at every
  cured state (the cure IS a recovery chit) and TRUE at the pre-wave transient, so it fires on a state the
  design treats as in-flight (witnessed, depth 13, deliberately). The laws that carry this study's claims are
  `UnwindContainmentA` and `NeverStuckShortUnwindRestA`. The same conditioner family rules out
  `RingCarriedEvenA` / `RingEvenNoReassertA` on the ring leg.
- **`ProbeNoShipLossL` is vacuously positive in every unwind config** — with `PayeeNeverReleases` armed the
  payee-side loss shape is a reversal, never a release; `ProbeNoShipReversalL` is the live form and is what
  the 3-party complete and the 4-party witness speak to.
- **The timely leg's PROPERTIES are safety/stability only**: `TSpecU` declares no fairness, so "all green"
  means no stability trip up to the cut, not eventual liveness (the standing 13.46 wall).
- **Argued, not run**: conf value-inertness under L2b (from `ConvergesMixL`); variants (a) and (b) entirely;
  the two-signed finality precedent is Model D's, measured on its own carrier, not on this one.
- **The profile's "what a cheat can do" unwind cell reads a cheat into a reachable honest state.** The
  mid-route release that lands the payer's unit in the releaser's partner (payer −1, partner +1, releaser 0)
  is the HEADLINE 1 witness, reachable with NO byzantine step; that a spiteful relay may *choose* to trigger
  it follows from `ReleaseByReceiverL` (a receiver releases its own receive on its own clock). No coalition
  invariant was run — the "one unit, direct-partner" bound is the containment results (C3/C4/C5,
  `UnwindContainmentA`), not a measured collusion ceiling.
- The belt-and-braces non-vacuity cross-check for the finality arm (a deliberately-unsound immediate-prev-only
  variant asserted VIOLATED) is still not built — parked as a `NOTE:` at the `ReverseCanFormL` definition;
  build it only if a later ranking mode makes the hand argument harder to trust.
