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

## Side-by-side profile (completed in -runs)

*Placeholder — the runs ticket fills this with the R-final / R-repair / partition-unwind / human-stall
four-way table (who bears a late commit, when is each side final, what needs humans, what a cheat with a
routine key can do, what a cheat with a STOLEN HIGH key can do, overlift), including the conflicting-override
and pre-promise-override measurements.*
