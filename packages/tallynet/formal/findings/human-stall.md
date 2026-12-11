# The human stall: suspend to a person instead of releasing (13.651)

**Question.** Take the leading mix under the final ranking with the three 13.6335 switches armed
(`GiveCommittedBlocksRelease`, `ChitCarriesProof`, `PayeeNeverReleases`) and REPLACE the deadline release with
a **stall to humans**: at a tally's per-position deadline the two partners co-sign a two-signed `stall` fact
that SUSPENDS the tally — no value moves, an alarm goes to a person; the lift is not decided. A stalled tally
may **self-heal** from the record before any person acts (a late commit ratification settles it committed, the
payee's void settles it void — switch `SelfHeal`), or be ended by an **override** — a fact signed with a
distinct HIGH key class (a separate key per party which the routine-key adversary does not hold), naming
commit or void, **untimed** (any time after the stall, or never). Rank:
`override › commit-proof / payee-void › stall`. This ticket builds the model and proves the 3-party
behaviour's shape (two-signedness, suspension, key separation, override decisiveness, convergence, the
dark-partner cost); the side-by-side risk/performance profile against R-final / R-repair / the partition
unwind is the companion runs ticket (quantify, do not decide).

**Setup.**
- The model: `Local.tla` § 13.651. Switches (overridable definitions, all defaulting off — byte identity with
  them off is the regression, exact, see Results): `HumanStall` (master — arms `SignStall` + the override
  layer and DISABLES `SignRelease`: the stall is the release's replacement, not an addition; the
  `ByzEarlyReleaseOn` pairing is rejected by ASSUME for the same reason), `SelfHeal`, `OverrideClass`
  (`"none"` | `"any-one"` | `"payer-payee"` | `"stalled-partners"`), `OverrideBeatsProof` (does an override
  outrank the double-signature reverse proof — default FALSE: the proof stays final above it, the A21 top
  rank), `VoidOverrideMode` (`"direct"` — the decided void alone reads none everywhere — or `"wave"` — the
  13.64 recov machinery zeroes as holders of the seen override reverse their tallies), `HighCompromised` (the
  parties whose HIGH key is stolen — `ByzOverride`; an overridable definition, not a CONSTANT, so no
  pre-existing cfg needed touching).
- State: five new variables, one pinned tuple `varsH` — `stall` (per-tally signer set; BOTH partners signed =
  `StalledL`), `ovrby` (per-OUTCOME override signer sets, so a partial or mismatched set never decides),
  `ovr` (the decided lift-level override: set once by the first signature completing the class quorum,
  monotone thereafter — later signatures accumulate in `ovrby` but never re-decide, so conflicting overrides
  under `"any-one"` are representable while the effective outcome stays the first decision), `oheld`/`onet`
  (delivery of the DECIDED override — the confirmation's held-not-god's-eye transport discipline; half-sign
  coordination is out-of-band human action, the conf precedent).
- Actions: `SignStall` (honest live partner, at `ReleaseTimeL(e)` — the 13.4897 per-position deadline reused —
  on a not-yet-committed tally; no payee carve-out: the payee may co-sign a stall on its receive, else the
  relay's give would be unstallable; gated `ovr = "none"` — a state-space cut: the deadline duty is discharged
  once the lift is decided), `SignOverride` (honest, high-key, untimed, some stall exists, class role guard,
  ONE signature per honest party ever — both faces is equivocation and belongs to `ByzOverride`),
  `ByzOverride` (a `HighCompromised` party signs either or both faces with no honesty/liveness/stall/role
  guard — the quorum is the form-verifiable decision rule), `PushOverrideL`/`DeliverOverrideL` (the decided
  fact's gossip), `OverrideReverseL` (wave mode: a holder of the seen void override reverses its own tallies
  via `recov` — the 13.64 one-signature precedent).
- Value: ONE new rank function `StallRankValueL` routed through BOTH `ContributionA` (→ `BalA`) and
  `PerEdgeValueL`, byte-identical off (its first arm is the old `RuleEffectL /\ ~recov` verbatim). On
  human-stall carriers: a commit override moves value on EVERY route tally, even a never-promised one — the
  override is the deciding record for the LIFT (the referee shape), not a per-tally chit (probing a
  pre-promise override is the runs ticket's business); a direct void zeroes everything; `recov` sits above a
  commit override unless `OverrideBeatsProof`; a stalled tally with no override moves value only by self-heal
  to commit. `ConvergesMixL` is deliberately FALSE on these carriers (the stall rank masks a committed edge's
  value — that is the point); its successor is `ConvergesHSL`, green in the search.
- Finality: `FinalValueL` branches to `FinalValueHSL` under the stall, keyed to `OverrideCanFormL` —
  CONSERVATIVE: while the class is armed and nothing has decided, the untimed human signature is treated as
  always still possible, so **nothing below an undecided override is strictly final** (the A21 shape keyed to
  the override instead of the byzantine payee). See the Finality paragraph below.

**Results.**

| Claim tested (plain words) | Result | How searched | Configs |
|---|---|---|---|
| Byte identity with every switch off: the stall layer adds NOTHING to any pre-existing space (`StallInertL` now checked on both legs) | holds — exactly 6,099,717 / 893,658 / depth 30 and exactly 45,566,435 / 4,977,717 / depth 33 | **complete** (~50 s / ~4.5 min) | LocalDirectOff, scratch-LocalMix3NoRelFinal |
| The honest 3-party carrier (stall + self-heal + any-one override, direct void): two-signedness (`HalfStallInertL` — a half-stall suspends nothing), suspension (`StalledMovesNoneL`), override decisiveness + quorum (`OverrideDecidesL`), key separation (`KeySeparationL`), the stall-mode convergence law (`ConvergesHSL`), the decided-rest containment (`NoHonestShortStallRestA`), `FinalValueStableL`, full inherited safety set | holds as far as searched | bounded (10 × 9-min checkpointed BFS: clean through depth ~18, 124.5 M generated / 94.9 M distinct, queue 59.8 M at the cut — **exhaustive deferred, checkpoint kept** at `/var/tmp/tlc/hs-carrier/26-12-10-23-01-18.073`) + simulation (16.3 M states / 284.7 k traces, mean depth 24, 0 violations) | LocalMix3HumanStall |
| A two-signed stall really forms at the deadline | fails — expected (witness, trace depth 4) | witness (BFS, 1 s) | scratch-LocalMix3StallForms |
| A stalled tally really self-heals COMMITTED (the late proof settles it, no person involved) | fails — expected (witness, trace depth 13) | witness (BFS, 7 s) | scratch-LocalMix3StallHealCommit |
| …and really self-heals VOID (the payee's NC settles it) | fails — expected (witness, trace depth 6) | witness (BFS, 1 s) | scratch-LocalMix3StallHealVoid |
| A commit override really decides (any-one quorum) | fails — expected (witness, trace depth 5) | witness (BFS, 1 s) | scratch-LocalMix3StallOvrCommit |
| A void override really decides (direct mode) | fails — expected (witness, trace depth 5) | witness (BFS, 1 s) | scratch-LocalMix3StallOvrVoid |
| The self-heal vs override RACE is reachable: an override decided while a stalled tally had already settled itself — the sign is untimed, so the after-heal order exists; the rank (override on top) resolves it | fails — expected (witness, trace depth 7) | witness (BFS, 1 s) | scratch-LocalMix3StallOvrAfterHeal |
| **THE CENTRAL COST vs the one-signed release: a dark partner blocks the stall** — a half-stall sits on a pending tally whose other partner is down; the tally can neither release (no such action exists) nor stall: stuck until the partner returns or an override ends the lift (measured against the release's behaviour in the runs ticket) | fails — expected (witness, trace depth 4; `Crashed = {B}`) | witness (BFS, 1 s) | scratch-LocalMix3StallDarkPartner |
| The WAVE void really fires: a void override zeroes through `recov` with no equivocation proof anywhere | fails — expected (witness, trace depth 6; `VoidOverrideMode = "wave"`) | witness (BFS, 1 s) | scratch-LocalMix3StallWaveVoid |

**Finality — why nothing below an untimed override is strictly final.** The override licence has no clock: it
is enabled from the first stall onward, forever, and a person may act or never act. So the finality predicate
can never discharge "no outranking fact can still legally be signed" for any value below the override while
the class is armed and nothing has decided — `OverrideCanFormL` holds, and `FinalValueHSL` deliberately grants
finality only (i) at a decided override (commit final once no superior reverse can form, or absolutely under
`OverrideBeatsProof`; a direct void final immediately; a wave void final per tally as `recov` lands), (ii) at
a `recov` proof when `OverrideBeatsProof` is FALSE — the double-signature reverse keeps the A21 top rank and
is the ONE thing final above a pending override, or (iii) with the class disarmed (`OverrideClass = "none"`),
where a stall without self-heal is a FINAL none (locked forever — exactly the liveness hostage the override
exists to cut), a self-healed commit is final, and a committed-clean unstalled tally is final as before. A
stalled `SelfHeal` VOID edge is deliberately NOT final (commit-wins `Refinalize` could still flip the record
to commit and the heal would then move value) — conservative, the safe direction. The `OverrideBeatsProof`
fork is the profile's open rank choice: FALSE keeps "a proven double-signature reverse can always be trusted"
(a cheated giver's cure survives any later human signature — but a human cannot undo a proof-backed reversal
either); TRUE makes the human key the absolute authority (an override can repair ANY outcome — including
overriding a legitimate recovery, with a stolen high key as the new single point of failure). Both directions
are representable in the model; the runs ticket measures them side by side.

**The design as a rule set (vocabulary 0 of `../docs/lift-rules.md`).** The 13.64 sketch's base (the leading
candidate's facts and ranks) with the release REPLACED by the stall pair:

```yaml
facts: [promise, vote, stall, override, reverse, confirm]   # release GONE on stall carriers
licences:
  stall(e):
    by: both(e)                          # TWO signatures, one per partner — accumulated halves
    requires: and(now >= deadline(e), state(e) # committed)  # the 13.4897 per-position deadline, reused
    # a half-stall binds nothing (HalfStallInertL); a dark partner therefore blocks the stall —
    # the measured cost vs the one-signed release
  override:
    by: quorum(OverrideClass)            # any-one | payer-payee | stalled-partners
    key: high                            # a DISTINCT key class per party; routine-key byz cannot sign it
    requires: some stalled tally exists  # untimed from then on — or never (the liveness point)
    scope: lift                          # ONE fact decides every tally (the referee shape)
rank:                                    # override › commit-proof / payee-void › stall
  - if: decided(override) = commit, then: value on EVERY tally     # unless a reverse proof outranks it
  - if: decided(override) = void,   then: none (direct) | reverse-wave (wave)
  - if: present(reverse(e)), then: none                            # above the override iff ~OverrideBeatsProof
  - if: stalled(e) and SelfHeal, then: follow the record (commit => value, void => none)
  - if: stalled(e) and not SelfHeal, then: none, suspended
  - …the R-final rank otherwise (no release exists in this mode)
```

**Vocabulary gaps** (reported here; `docs/lift-rules.md` is developer-owned and was not edited):
- **Key classes**: `signed(override, high)` — vocabulary 0 has signers but no notion of WHICH key of a party
  signed; the override's whole security story is the separate high key (`KeySeparationL` is checked by
  construction here, it cannot yet be *stated* in the rule language).
- **The two-signed `stall`** — a fact carrying both endpoints' signatures on one record (the Model D
  supersession-record shape, the same gap 13.64's variant (a) hit); modelled here as accumulated single
  halves with the rank reading only the completed pair.
- **A quorum over signer ROLES** (`payer-payee`, `stalled-partners`): the licence needs "these particular
  parties co-signed the same outcome" — form-verifiable on the signed facts, but vocabulary 0 has no
  multi-party quorum term.
- **Untimed licences**: every vocabulary-0 licence so far is record- or clock-gated; the override is enabled
  forever once armed, which is what breaks finality below it — a rank language that wants finality statements
  needs to express "this licence never expires".
- Model-level gaps surfaced by the design (for the runs ticket and beyond): a **byzantine stall-half is
  unmodelled** (`SignStall` is honest-only — a routine-key cheat co-signing a stall to freeze a tally it is
  losing is future work); **half-sign coordination is out-of-band** (only the DECIDED override travels —
  nothing models two humans failing to meet); on routes ≥ 4 parties a `stalled-partners` quorum can become
  satisfied by a LATER stall completing around already-given signatures without any signing step to decide
  `ovr` — unreachable at 3 parties (every signer is a partner of the first stalled tally), re-examine before
  trusting `OverrideDecidesL` on larger carriers.

**Lift-model statements this bears on** (ids as `docs/lift-model.md` defines them; nothing developer-owned
was edited).
- **A21 (harm repairable).** The stall converts R-final's *permanent* late-message short into a *suspended*
  one: nobody is short at a decided rest (`NoHonestShortStallRestA`, green as far as searched), but the price
  is paid in finality — nothing below an undecided override is final, ever, until a person acts.
- **C9 (refusal = outage).** Sharpened: the dark-partner witness shows a tally that can neither release nor
  stall — the two-signed form imports Model D's liveness-hostage shape at the per-tally level.
- **C11 (clocks need not agree).** The stall inherits the release's deadline machinery unchanged; the race a
  release loses (late commit) is exactly what `SelfHeal` turns into a heal.
- **A20 (attributability).** The stall halves and override faces are signed facts; a signer of both override
  faces is self-proving equivocation of the HIGH key (representable via `ByzOverride`, measured in -runs).

**Caveats — read before citing a green.**
- **The carrier search is NOT complete.** The stall layer multiplies the space well past the 13.64 carrier
  (15.2 M distinct complete) — at the 2.5 h chain budget the BFS had covered 94.9 M distinct states (clean
  through depth ~18, frontier at 19, queue 59.8 M and still growing; ~1.5 h of chain). Every invariant in the
  holding set was checked on every one of those states, and a 9-minute depth-100 simulation pass (16.3 M
  states / 284.7 k traces) found nothing — evidence, not proof. The checkpoint is kept at
  `/var/tmp/tlc/hs-carrier/26-12-10-23-01-18.073`; resume with `-recover` to finish out of band. All eight
  witness probes have exact minimal BFS counterexamples (reachability proofs); both byte-identity legs are
  complete and exact.
- **`ConvergesMixL` must not be checked on human-stall carriers** — deliberately FALSE there (a committed
  edge's value is masked by the stall rank); `ConvergesHSL` is the successor and is in the holding set.
  Likewise `FallbackContainmentA` / `NeverStuckShort*` are release-world conditioners (their rests read
  `AllDealtL`, which a stalled tally never satisfies): the stall-world law is `NoHonestShortStallRestA` over
  `AllDealtHSL`.
- **The carrier's `RecovInertL` is green** (honest payee, no release-trigger, direct void): `recov` never
  moves there, so the rank's reverse-vs-override arms (`OverrideBeatsProof`) are exercised only by the wave
  witness and otherwise UNMEASURED — the stolen-key and proof-vs-override carriers are the runs ticket.
- **`HighCompromised = {}` in every config here**: `ByzOverride` is built and type-checked but never fires in
  this ticket's searches; its reachability and damage profile are -runs deliverables.
- **The timely leg does not exist yet**: `LocalMixTimely`'s `TNextU` restriction wrappers do not include the
  stall actions — a kept-duties stall study must add them first (noted in the runs handoff).
- **A commit override moves value on EVERY route tally, even one whose giver never promised** — the deciding
  record is lift-level by design (the referee shape). Whether that is acceptable pre-promise is a question to
  measure (probe a pre-promise override in -runs), not a model accident.
- **Argued, not run**: the stability hand-checks of `FinalValueHSL`'s arms (ovr monotone; wave recov only
  under a void override; no release ever lands under the stall; a committed tally never gains stall halves)
  are checked indirectly by `FinalValueStableL` on the bounded search, not by a complete one.

# The human stall measured (13.652)

The runs ticket: longer routes, cheating and compromised-key carriers, the four variant axes, liveness, and
the side-by-side profile. No new machinery beyond per-module value selections, witness probes, and the two
amendments documented below; the -model sections above are unchanged. **Search honesty, stated once:** only
the two byte-identity legs are complete and exact. Every stall carrier below is a bounded BFS time-cut
(~7-minute checkpointed leg, 4 workers, checkpoints kept under `/var/tmp/tlc/run652-*`) plus a depth-60
simulation pass — timeout snapshots, not proofs, and the counts are not comparable across configs. Every
witness is an exact counterexample (a reachability proof at its size); the BFS ones are minimal-depth, the
simulation-found ones are not minimal.

**Results — carriers** (expected NO violation; all held as far as searched).

| Carrier (cfg) | What it arms | Bounded cut | Simulation |
|---|---|---|---|
| `LocalMix3StallByzRelay` | Routine-key byzantine relay B beside the stall (any-one, direct void): `KeySeparationL`, `RecovInertL` headline | clean through depth ~16; 37.1 M gen / 7.4 M distinct, queue 4.2 M | 3.2 M states / 48.5 k traces, 0 violations |
| `LocalMix3StallByzPayee` | Routine-key byzantine payee C (double-signing voter): recovery LIVE beside the stall for the first time; rank's reverse-vs-override arms exercised | clean through depth ~13; 27.4 M / 7.2 M, queue 5.2 M (after the `NoHonestShortStallRestA` amendment below) | 3.3 M / 30.7 k, 0 |
| `LocalMix3StallHighComp` | Stolen payee HIGH key under "any-one" (`ByzOverride` live) | clean through depth ~15; 20.8 M / 4.6 M | 3.7 M / 69.5 k, 0 |
| `LocalMix3StallPayerPayee` | Variant (a) joint class "payer-payee"; `NoLatentQuorumL`, `PPConflictNeedsEquivL` | clean through depth ~17; 20.9 M / 4.1 M | 2.1 M / 39.1 k, 0 |
| `LocalMix3StallPartners` | Variant (a) joint class "stalled-partners"; `NoLatentQuorumL` (the -model hand argument, checked at 3) | clean through depth ~17; 20.0 M / 3.9 M | 2.0 M / 33.2 k, 0 |
| `LocalMix3StallPPStolen` | Stolen high key under the JOINT class: `OvrNeedsSoundKeyL`, `PPConflictNeedsEquivL` | clean through depth ~16; 22.2 M / 4.0 M | 2.2 M / 39.2 k, 0 |
| `LocalMix3StallWave` | Variant (c) `VoidOverrideMode "wave"`: the override-driven `recov` arms of `NoHonestShortStallRestA` / `FinalValueHSL` | clean through depth ~16; 22.7 M / 4.9 M | 6.3 M / 107.3 k, 0 |
| `LocalMix4HumanStall` | 4-party honest carrier ⟨A,B,C,D⟩, any-one, direct void | clean through depth ~13; 15.8 M / 3.8 M | 4.9 M / 47.3 k (mean depth 36), 0 |
| `LocalRingMix4HumanStall` | Ring ⟨A,B,C,D⟩, byzantine originator A (double-signing voter — recovery live on the ring) | clean through depth ~12; 15.8 M / 4.1 M | 3.8 M / 20.5 k (mean 43), 0 |
| `LocalMix5HumanStall` | 5-party honest, simulation-only by design (no stall-layer verdict flips with a second remote relay) | — | 4.2 M / 28.1 k (mean 45), 0 |

**Results — witness probes** (each "fails" is the intended outcome: the shape is reachable).

| Witness (cfg `scratch-…`) | Shape proved reachable | Search |
|---|---|---|
| `LocalMix3StallHonestConflict` | Two HONEST people sign opposite faces under "any-one" (`ProbeNoOvrConflictL`) | BFS depth 8, 1 s |
| `LocalMix3StallUnseenOvr` | Lift decided while a live honest party has not seen the override (`ProbeNoUnseenOvrL`) | BFS depth 7, 1 s |
| `LocalMix3StallPreStallOvr` | A stolen key decides with NO stall anywhere (`ProbeNoPreStallOvrL`) | BFS depth 4, 1 s |
| `LocalMix3StallPrePromiseOvr` | A commit override moves value on a never-promised tally (`ProbeNoPrePromiseOvrL`) | BFS depth 4, 1 s |
| `LocalMix3StallHighEquiv` | One high key on BOTH faces — self-proving equivocation (`ProbeNoHighEquivL`) | BFS depth 4, 1 s |
| `LocalMix3StallAnyOneStolen` | A decided override carrying ONLY the stolen key (`OvrNeedsSoundKeyL` violated under "any-one") | BFS depth 4, 1 s |
| `LocalMix3StallVoidClawback` | Direct void claws back a committed-toward-payee tally with no per-tally fact (`ProbeNoVoidClawbackDirectL`) | BFS depth 14, 20 s |
| `LocalMix3StallWaveClawback` | The same clawback through `recov` with no equivocation proof (`ProbeNoVoidClawbackWaveL`) | BFS depth 15, 61 s |
| `LocalMix3StallRefusalLock` | The force-stall refusal: half-stall at clock end, NOTHING stalled, override licence dead (`ProbeNoRefusalLockL`) | BFS depth 6, 1 s |
| `LocalMix3StallProofShield` | Proof + commit override share a tally; the PROOF wins under the default rank (`ProbeNoProofShieldL`) | BFS depth 11, 26 s |
| `LocalMix3StallOvrBeatsProof` | The same clash; the OVERRIDE wins under `OverrideBeatsProof` (`ProbeNoOvrBeatsProofL`) | BFS depth 11, 23 s |
| `LocalMix3StallPPDisagree` | Payer/payee half-sign opposite faces: no quorum can ever complete — the joint override is BRICKED (`ProbeNoPPDisagreeL`) | BFS depth 8, 1 s |
| `LocalMix4StallMidSplit` | **The 13.64 mid-route shape under the stall**: {B,C} stalled while {A,B} is committed-clean and value-moving, lift undecided (`ProbeNoMidStallSplitL`) | simulation (depth-40 walks), 31-state trace, 5 s — after BFS came up clean through depth 15 (35.2 M distinct over three chained legs): the shape needs the full promise gossip, two clock ticks, both stall halves and the late proof hopping to A, so it sits beyond BFS reach; not a minimal trace |
| `LocalMix4StallVoidHeals` | A decided void claws back the committed-clean payer-side tally: no "payer paid, sale failed" rest survives a decided void (`ProbeNoVoidHealsSplitL`) | simulation, 39-state trace, 2 s |
| `LocalMix4StallLatentQuorum` | **The -model caveat, confirmed at 4**: under "stalled-partners" a later stall completes a quorum around already-given signatures with no signing step left to decide — complete quorum on the record, lift undecided (`ProbeNoLatentQuorumL`) | simulation, 31-state trace, 2 s |
| `LocalRingMix4StallForms` | A two-signed stall really forms on the ring (honest-pair tally) | BFS depth 5, seconds (4,907 gen / 2,104 distinct) |
| `LocalRingMix4OvrWrap` | A decided commit override's value crosses the WRAP edge exactly as a route edge | BFS depth 7, seconds (29,035 / 10,663) |

**Results — liveness** (expected VIOLATED; the violation is the finding) and the byte-identity gate.

| Config | Claim | Result |
|---|---|---|
| `LocalMix3StallLassoNoHeal` | `StallsResolveL` (eventually every stalled tally is decided), machines fair / people never act, SelfHeal OFF | **VIOLATED** — 17-state stutter lasso, found at the periodic liveness check over 1.4 M closed states (6 min 58 s, 8 workers) |
| `LocalMix3StallLassoDarkPayee` | Same, SelfHeal ON, payee may crash pre-vote | **VIOLATED** — 15-state stutter lasso (3 min 16 s) |
| `LocalDirectOff` + `scratch-LocalMix3NoRelFinal` (re-run after this ticket's edits) | Byte identity, both legs | holds — exactly 6,099,717 / 893,658 / depth 30 and 45,566,435 / 4,977,717 / depth 33 (complete, ~50 s / ~4 min) |

**Two amendments this ticket made (model statements found underspecified, defensible reading taken):**

1. **`NoHonestShortStallRestA` gained the mid-wave exclusion.** On the byzantine-payee carrier the original
   form was violated at depth 11 in 24 s: C double-signs, both edges commit, B attaches `recov` on {A,B} and
   is transiently short until it also attaches on {B,C} — the classic mid-recovery-wave state that
   `CarriedContainmentA` excludes via `RecovQuietA` and `RecoveredEvenA` excludes via wave-done. The -model
   form never met it because `recov` was structurally dead on every -model carrier (`RecovInertL` green). The
   amendment adds `ProducedEquivs # {} => \A e \in ReversibleEdges : recov[e]` to the antecedent
   (`RecoveredEvenA`'s exclusion verbatim — plain `RecovQuietA` would contradict the wave-void arm, where
   `recov` IS the resolution). Vacuously true on every -model carrier: no -model verdict changes. The
   amended law then held the full byzantine-payee cut. This was a law-conditioning gap, not a design harm —
   the state is the recovery wave mid-flight, cured by the victim's own next signature.
2. **`LocalMix5.tla`'s containment-geometry ASSUME pins** were hardcoded to the module's pre-existing
   byzantine selection `{E}` and false under the new honest selection; they now take the same
   Byzantine-conditional IF form `LocalMix3.tla` uses, preserving the exact prior truth for `{E}`.

## Variant axes

**(a) Who may override.** Under `"any-one"` two conflicting overrides from two HONEST people are reachable
(HonestConflict, depth 8) — both are signed, attributable facts, but the effective outcome is the FIRST
quorum completion: a temporal tiebreak that an offline verifier cannot reconstruct from the signature record
(`ovrby`) alone. In the model, consistency survives because only the DECIDED fact travels (`oheld`/`onet`)
and `ConvergesHSL` reads it — but the record itself does not determine the winner. **That is a real finding
against `"any-one"`**: the decision is form-verifiable only with a trusted order, not from signatures. Under
the joint classes, two complete conflicting quorums require one key on both faces
(`PPConflictNeedsEquivL`, green on both joint carriers) — any conflict is self-proving high-key equivocation,
attributable from the record alone. The joint classes' price: honest disagreement BRICKS the override
(PPDisagree, depth 8 — payer and payee half-sign opposite faces, each honest key signs once ever, no quorum
can ever complete; only self-heal can then end the stall), and `"stalled-partners"` loses form-verifiability
at ≥ 4 parties (LatentQuorum: a complete quorum on the record that decided nothing — the quorum's meaning
depends on WHICH stall existed when each half was signed, which the signatures do not carry).

**(b) Override vs fraud proof.** Both directions measured on the same clash (a double-signature `recov`
proof and a commit override sharing a tally): under the default rank the proof wins (ProofShield — value
none on the reversed tally, the A21 top rank kept: nothing a person signs can overrule proven fraud, and a
cheated giver's cure survives any later override); under `OverrideBeatsProof` the override wins
(OvrBeatsProof — value moves on the reversed tally: the human key is the absolute authority, can repair ANY
outcome including a legitimate recovery, and the stolen high key becomes the single point of failure —
nothing is ever strictly final below it). Same open rank question as `lift-rules.md` § Open; both arms green
on their carriers; profiled, not decided.

**(c) Void override on the payee side.** `"direct"`: the decided void alone reads none everywhere — a
committed-toward-payee tally is clawed back with NO per-tally fact on the tally itself (VoidClawbackDirect,
depth 14): the receiver's unit vanishes against a lift-level record; everyone square at rest (the carrier's
`NoHonestShortStallRestA` green), but a per-tally auditor sees a committed tally whose value is none for a
reason recorded only at the lift. `"wave"`: the same clawback runs through `recov` as holders of the SEEN
override reverse their own tallies (WaveClawback, depth 15 — a `recov` with no equivocation proof behind it:
`recov` stops meaning "proven fraud" on wave carriers) — slower (per-holder signatures), but each clawback
is a per-tally signed fact, and value zeroes only as each holder acts (`~SeenOverrideL` holders still read
the stall-locked value meanwhile). Both modes end honest-even at rest (wave carrier green incl. the wave
arms); they differ in WHERE the clawback is recorded (lift-level vs per-tally) and in the transient (direct
is atomic-at-decision; wave has a propagation window). At 4 parties the void closes the mid-route split from
the payer's side in both framings (VoidHeals): no "payer paid, sale failed" rest survives a decided void.

**(d) Self-heal on/off.** SelfHeal ON: a stall ended by the record alone — late commit ratification
(HealCommit) or the payee's void (HealVoid), no person involved; the heal-vs-override race resolves by rank
(OvrAfterHeal). SelfHeal OFF: the NoHeal lasso shows the cost exactly — in the violating behavior the record
late-COMMITS every tally after the stall formed, and the stalled tally stays suspended FOREVER anyway: payer
A paid (−1, its unstalled tally committed-clean), relay B holds the unit (+1), payee C unpaid, locked
undecided until a person signs. **SelfHeal off turns the 13.64 mid-route split into a permanent suspension
reachable even at 3 parties, with the cure sitting unread in the record.** What self-heal buys, measured:
every stall whose decision CAN reach the record ends by itself; what remains for people is the set below.

## Liveness — live iff a person acts

`StallsResolveL` (eventually every stalled tally is decided) is VIOLATED on both lasso legs: with machines
weakly fair and no human ever signing, the stalled parties are locked forever. Both counterexamples are
stutter lassos at machine-quiescent states — which is forced by the model's shape: every non-stutter action
is monotone (clock, message consumption, append-only records), so no real cycles exist and "locked forever"
always means "nothing left for the machines to do". Concretely: (NoHeal, 17 states) {B,C} stalls at its
deadline, the payee's commit vote then ratifies every edge, and with SelfHeal off the suspension outlives
its own cure; (DarkPayee, 15 states) {A,B} stalls two-signed, C crashes before voting or co-signing, so
{B,C} is half-stalled forever and no record decision can ever exist for the heal to read — B is locked on
BOTH its tallies. The needs-a-person set at 3 parties: a **dark payee** (no decision can form), a **dark or
refusing partner** (the half-stall — and the refusal also kills the override licence, see Cheats), and
**SelfHeal off** (any stall at all). A dark party BETWEEN a stall and the payee self-heals at 3 parties only
because the gossip ring's closing link routes the proof around it — a 3-party artifact, not a general claim.

Search note: the lasso legs could not close on the full carrier (liveness search cannot checkpoint-chain,
and the quiescent states sit at maximal depth), so `LocalMix3.tla` defines a dedicated shrunken leg — next
relation closed over the machines alone (`HSNoHumanSpecL`; plus an unforced crash for the dark-payee leg,
`HSNoHumanCrashSpecL`), equivocation and the recovery licence off (pure space multipliers with no resolution
arm). A violation under these specs is precisely "every fair machines-only behavior leaves a stall
undecided"; that a person's override DOES resolve it is separately witnessed (OvrCommit/OvrVoid, -model).
The lasso cfgs' invariant set doubles as the SelfHeal-off safety sweep, but over machines-only behaviors —
narrower than the carrier sweeps above.

## Key separation and the stolen high key

**Routine keys (measured, both byzantine carriers):** `KeySeparationL` green as far as searched — a
routine-key byzantine party never appears on an override face or inside a stall half it did not honestly
sign. A routine-key cheat cannot forge an override, cannot complete a two-signed stall alone, and (relay
carrier) `RecovInertL` confirms a non-voter cannot even summon the recovery layer. Its whole arsenal under
the stall is **silence** — see Cheats.

**The stolen high key, by class:** under `"any-one"` one stolen key decides the ENTIRE lift, its way, any
time — with no stall anywhere (PreStallOvr, depth 4: the licence's stall precondition binds only honest
signers), on never-promised tallies (PrePromiseOvr, depth 4: the lift-level record pays every route tally
into existence), and the decided record can carry the stolen signature alone (`OvrNeedsSoundKeyL` violated,
AnyOneStolen). Maximal blast radius: the key IS the lift. Under the joint classes the same stolen key
decides NOTHING alone — every decided override still carries an uncompromised co-signer
(`OvrNeedsSoundKeyL` green on the PPStolen carrier cut), and forcing a conflict requires putting the stolen
key on both faces, which is self-proving equivocation (`ProbeNoHighEquivL` witness; `PPConflictNeedsEquivL`
green). **Who bears it:** under `"any-one"`, everyone on the route (a stolen-key commit charges every giver,
a stolen-key void claws back every receiver — though each outcome is itself an all-or-none rest: nobody
short relative to that outcome); under the joint classes, nobody — the lone stolen key only half-signs. The
lie-at-the-override (a compromised party signing the face against its own knowledge) is the same mechanics:
decisive alone under any-one, needs a deceived co-signer under the joint classes.

## Cheats under the stall — the force-stall refusal

The refusal cheat costs the refuser nothing and needs no keys: a partner that simply never co-signs leaves
the other holding a half-stall on a pending tally — which can neither stall (two-signed), nor release (no
such action exists in this mode), **nor summon a person**: the override licence requires some stall to
exist, and nothing is stalled (RefusalLock, depth 6 — half-stall at clock end, override licence dead). The
stuck party's exposure: its promised unit stays pinned (capacity locked) indefinitely, unwound only if the
refuser returns, the record self-heals the tally, or some OTHER tally on the route stalls and arms the
licence. Compare the release's walk-away bound: under R-final the same silence costs the honest partner at
most the deadline wait, after which its own one-signature release frees the unit (and the cheat's maximum
gain is the one-unit walk-away). The stall trades that self-service exit for repairability: the refusal
victim is never SHORT (nothing moved — vs R-final's permanent one-unit short when the release races a late
commit), but it is LOCKED with no unilateral cure, and C9 is sharpened: a refuser and a dark partner leave
byte-identical records (a lone half-stall) — the stall half is signed, so the honest signer can at least
prove IT acted; the silence proves nothing about why.

## What stays locked, for whom, until when

While a tally is stalled and the lift undecided, nothing has moved: every balance sits at 0, nobody is short
against `Intended` (`StalledMovesNoneL`; the -model containment) — the harm is entirely **capacity**: each
promised stalled tally pins one unit of its giver's credit line (the derived-reservation pending arm reads 1
while no decision exists). At 3 parties fully stalled: both tallies pinned, so the payer and the relay each
carry one locked unit and all three parties wait. At 4 parties the mid-route split (MidSplit witness) is
sharper: the payer has PAID (−1, its tally committed-clean and value-moving) and its neighbour holds the
unit (+1) while the stalled segment suspends the sale — the 13.64 "failed sale, payer paid" shape
reproduced, but as a LOCKED-UNDECIDED state rather than a rest: a decided void claws the payment back
(VoidHeals), a decided commit or the self-heal completes the sale, and the containment law judges only
decided rests. **Until when:** a decision reaching the record (self-heal), or a person (override) — or, per
the lassos, forever. **Overlift (argued, not run):** no release and no reassert exist under the stall, so no
licence ever frees or re-takes room — the overlift road is structurally absent on these carriers; lift2 was
not armed, so this is an argument from the action set, not a search result.

## Consistency — a who-has-seen split, not a value split

An override reaches parties through explicit delivery (`oheld`/`onet`), and the lift can be DECIDED while a
live honest party has not yet seen it (UnseenOvr, depth 7): that party still computes the stall-locked value
and stays suspended while its neighbours settle. This is a delivery split — who has seen the deciding fact —
not a value split: `ConvergesHSL` (all parties that HAVE the facts agree) stayed green on every carrier cut
and simulation. A party the override never reaches stays stalled indefinitely (its exit is then the same
needs-a-person set as above, with the person's signature already existing elsewhere). The `"any-one"`
conflicting-override caveat from variant (a) sits on top of this: delivery converges on the decided fact,
but WHICH fact decided is temporal, not record-derivable.

## Deferred / out of scope

- **The timely (kept-duties) leg is deferred**: `LocalMixTimely`'s `TNextU` restriction wrappers do not
  include the stall actions; adding them is model work beyond this ticket's remit (noted in the -model
  caveats already). No kept-duties stall claim is made anywhere above.
- **A byzantine stall-half remains unmodelled** (`SignStall` is honest-only): a routine-key cheat co-signing
  a stall to FREEZE a tally it is losing is future work — on the ring carrier this is partially structural
  (the byzantine originator is a partner of both its tallies, so {A,B} and the wrap {D,A} can never stall
  at all; only the honest pairs {B,C}/{C,D} are stallable).
- **Developer-doc implications (reported, not edited):** `docs/lift-rules.md` § Open gains two measured data
  points — the override-vs-proof rank fork is now witnessed both ways, and `"any-one"`'s temporal tiebreak
  is a form-verifiability failure its vocabulary cannot currently express (the gaps list in the -model
  section stands; add "a quorum whose meaning is order-dependent" to it when that file is next revised).
  `findings/summary.md` § Where we stand may want one line: the human-stall profile is complete and sits in
  this file's side-by-side table.

## Side-by-side profile

Every answer to a late commit, one row per question. The R-final / R-repair / partition-unwind columns
restate [leading-mix.md](leading-mix.md) § Final vs repair and [partition-unwind.md](partition-unwind.md)
§ The profile (verbatim in substance); the human-stall column is this study. Strengths: complete only at
3 parties / byte-identity; everything larger is bounded + simulation. Report, do not decide.

| Question | R-final | R-repair | R-final + partition unwind | Human stall (variants inline) |
|---|---|---|---|---|
| **Who bears a late commit — honest short, who and how much** | The relay whose receive released before the late commit arrived: short ONE unit, **permanent** — no licence can ever fix it (witnessed at 3 and 4) | Nobody permanently: the reassert repairs the loss (complete at 3 honest). Residue: the in-flight window + the C4 outage loss (a crashed receiver cannot reassert) | At 3 nobody, provably (all-or-none, complete). At ≥ 4 the mid-route hole: **the payer bears it** — paid (−1) for a dead sale, neighbour holds the unit (+1); one unit, payer's own tally | **Nobody is ever short at a decided rest** (containment green on every carrier incl. byzantine-payee after the mid-wave amendment; direct AND wave void). The late commit becomes a self-heal, not a loss. The price is paid in LOCKED capacity and finality, not in value |
| **Overlift** | None — no licence re-takes freed room | **Real `BoundL + 1`** via the reassert; ceiling holds; borne by the honest giver whose freed room was re-lent | Value overlift zero; raw-metric break is an accounting artifact, value-dead | None, argued: no release and no reassert exist in this mode — nothing frees room, nothing re-takes it (action-set argument, lift2 not armed) |
| **Failed sale** | The sale fails cleanly when votes fail; the late-commit race converts one relay's unit into the permanent short instead | Sale completes late via repair, or fails with the transient window | ≥ 4: "payer paid, sale failed" is a REST (needs out-of-band refund) | The same split shape is reachable (MidSplit, 4 parties) but **locked-undecided, never a rest**: a decided void refunds the payer in-protocol (VoidHeals), a decided commit / self-heal completes the sale. SelfHeal OFF makes the split permanent-unless-override even at 3 (NoHeal lasso) |
| **What stays locked, and how long** | Nothing: the release frees each relay's unit at its own deadline — self-service exit, which is exactly what the permanent short pays for | Freed room is re-lent and the reassert re-takes it: the overlift window, until the stack unwinds | Locked only until the wave completes; the lost-confirmation stuck state waits on the payer | **One unit per promised stalled tally, pinned at its giver** (3-party full stall: payer + relay each 1; 4-party split: payer −1 / neighbour +1 held undecided). Until: self-heal, an override, or **forever** — both lassos: live iff a person acts |
| **What needs a person** | The permanent short itself (victim holds proof, no recourse) | The C4 outage; byzantine unfixable rest OPEN | The ≥ 4 failed sale (refund), the ≥ 4 ship loss, the lost confirmation | The measured set: a dark payee, a dark OR refusing partner (half-stall — and the refusal kills the override licence itself, RefusalLock), SelfHeal off. Everything else self-heals at 3 parties; the honest conflict under the joint classes (PPDisagree) bricks the override and falls back to self-heal |
| **What a routine-key cheat can do** | Walk-away bound: withholder's +1 collapses against a live payee | The timed revive — within walk-away, attributable | A spiteful mid-route release kills the sale at no cost to the releaser; burns the payer's unit into its neighbour's hands | **Silence only** (`KeySeparationL` green on both byz carriers): refuse to co-sign — partner locked, not short, no unilateral cure, override licence dead if nothing else stalls; record identical to an outage (C9 sharpened). Cannot forge, complete, or end a stall alone |
| **What a STOLEN HIGH key can do** | — (no high key exists) | — | — | `"any-one"`: decides the whole lift, any face, any time, stall or no stall, promised or not (PreStallOvr / PrePromiseOvr / AnyOneStolen) — the key IS the lift. Joint classes: **nothing alone** (`OvrNeedsSoundKeyL` green); a forced conflict is self-proving equivocation (`PPConflictNeedsEquivL`). Both-faces signing is attributable (HighEquiv) |
| **When are values final** | Immediately at signing — why the loss is permanent | A released none is provisional while a commit proof can exist | Payer side final at release (geometry pin); payee side final when every payer-side tally is committed-clean | **Nothing below an undecided override is final, ever**, while the class is armed (the untimed licence): finality only at a decided override, at a `recov` proof (unless `OverrideBeatsProof`), or with the class disarmed — where a stall without self-heal is a final NONE, the locked-forever hostage. The (b) fork: proof-final-above-override keeps "proven fraud always stands"; override-final makes the human key absolute and nothing strictly final below it |
| **Consistency / attributability of the resolution** | Record-derivable (signed releases, proofs) | Record-derivable (receiver-signed reassert) | Record-derivable (signed reverses; the confirmation is a proof only at 3) | Joint classes: record-derivable, conflicts self-proving. `"any-one"`: the WINNER of a conflict is temporal, NOT derivable from `ovrby` — a trusted order or single decision fact is load-bearing (the finding against any-one). Delivery splits are who-has-seen, never value splits (`ConvergesHSL` green) |
