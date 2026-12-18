# Local lift: no voters, no referees, partners release each other after a timeout

**Question.** Can a lift settle on local facts alone — the payee the only party that signs the outcome, and a
timed-out tally freed between its two partners — and who ends short, stuck or overlifted when it can't?
Four variants: L0 (two-party release, as written), L1 (carried release), L2a (payer's confirmation beats a
release), L2b (release beats the confirmation). Then: what can a cheat or a coalition gain, and what proof is left?

**Setup.**
- Payee is the sole voter (commit or early void). Commit spreads payee→payer, void payer→payee.
- L0: after expiry + grace, only the tally's **receiver** may sign a release; a release outranks a later commit
  (the reverse of the silence rule). Optional `SeekFirst`: release your giver only once your own give is dealt with.
- L1: a party that has *seen* a release on its receive-tally may release its give-tally alone and pass a token on.
- L2: the payer signs a confirmation once its own give is committed and unreleased; "shipped" = the payee holds it.
  L2a lets a receiver that has seen it re-assert a released tally; L2b leaves it as information only.
  A second abstract lift (`lift2`) reuses freed credit to measure overlift (limit 1 per partner).
- Shapes: payment `⟨A,B,C,D⟩`, 5 and 6 nodes, a 5-node ring; `LocalDirectOff` is 3 nodes.
- Faults: permanent crashes, any message delay, no direct payee→payer path (one config).
- Cheats: hide the commit, relay withholds, false "my receive was released", early release, refuse to release,
  withhold or blind-sign the confirmation, payee double-signs (recovery armed), timed re-assertion. Coalitions:
  {payee, its giver}, two adjacent relays, {payer, payee}; a cheating ring originator.
- Left out: goods (shipping is reasoning), a real clock skew beyond the grace window (votes are not clock-gated),
  temporary outages other than delay, a release signature withheld after signing (L0 release is seen by both at once).

**Results.**
| Claim tested (plain words) | Result | How searched | Configs |
|---|---|---|---|
| A tally's value depends only on what was signed, not arrival order; ledger append-only, receiver-signed | holds | bounded + simulation | LocalConverge, LocalBreakSilent, LocalTwoBreaks, LocalDropAfterRelease, LocalCircular |
| Releases, commits, the clean end, the early void really happen; ignoring releases changes balances | witness found | simulation | scratch-LocalReleaseProbe, scratch-LocalCommitProbe, scratch-LocalCleanEndProbe, LocalEarlyVoid, scratch-LocalDigestProbe |
| A commit in flight can ratify a tally already released; a grace period cannot prevent it | witness found | simulation | scratch-LocalRaceProbe, scratch-LocalGrace1, scratch-LocalConfirmGrace1 |
| L0: with everyone honest and no break, no relay ends short | fails (receivers sign without seeking first) | simulation | scratch-LocalStrandProbe, scratch-LocalCircularStrand |
| L0: one silent party hurts only its direct partners (C5) | fails (receivers sign without seeking first) | simulation (steered) | scratch-LocalRemoteShortBSW, scratch-LocalDirectShortBS |
| L0: a giver can always get its pending give freed (and a party between two silences avoids loss) | fails | simulation (one steered) | scratch-LocalStuckGiveBS, scratch-LocalIsolatedStuckTB, scratch-LocalFreedThenDarkDR, scratch-LocalIsolatedShortTBW |
| `SeekFirst` makes the stuck-give state unreachable (the lock spreads payer-side instead) | holds | bounded + argued | scratch-LocalSeek, scratch-LocalSeekBS |
| The early void leaves everyone exactly even | holds | bounded + simulation | LocalConverge (and every L0 config) |
| No direct payee→payer path and B dark: payer never learns commit or void | holds | complete | LocalDirectOff |
| L1: no live honest party except the payee is short at rest | holds | bounded + simulation | LocalCarriedPayee, LocalCarriedConverge, LocalCarriedTwoBreaks, LocalCarriedDropMid, LocalCarriedCircular |
| L1: the loss lands on the payee (exactly its payment) or on a dark party | holds / witness found | bounded + simulation | LocalCarriedPayee, scratch-LocalPayeeSinkProbe, scratch-LocalCarriedDarkSinkCC, scratch-LocalCarriedLossAtDropCDW |
| L1: the matching +1 rests at the giver of the first released tally | argued (from traces) | — | scratch-LocalCarriedDarkSinkCC, scratch-LocalCarriedDarkShortCT |
| L1 ring: everyone exactly even at rest | holds | bounded + simulation + argued | LocalCarriedCircular |
| L1 without ordering: a remote token cannot let the payer start an unwind | fails | simulation | scratch-LocalCarriedUnorderedStart (rest of set holds: scratch-LocalCarriedUnordered) |
| L0/L1/L2b: nothing revives a released tally; no overlift | holds | bounded + simulation | LocalCarried*, LocalConfirmRaceB |
| L2a: at the healed rest everyone, payee included, is at its intended balance | holds | bounded + simulation | LocalConfirmPaid, LocalConfirmPartial, LocalConfirmN5, LocalConfirmCircular |
| L2a: exposure stays within the credit limit | fails — expected (worst `BoundL + 1`; ceiling argued) | simulation; shape bounded | scratch-LocalOverliftProbe, LocalConfirmRaceA |
| L2b: a payee holding the confirmation and the commit proof keeps its payment | fails — expected | simulation | scratch-LocalShipLossProbe |
| The payer's confirmation shows every chit on the route is good | fails | simulation (one steered) | scratch-LocalConfirmNotProof, scratch-LocalConfirmRemoteN5, scratch-LocalBlindConfirmW |
| A confirmed payer chit is never released (payment shape / ring) | holds / fails — expected on ring | bounded + simulation / simulation | LocalConfirmPaid…N5 / scratch-LocalConfirmWrapRelease |
| A lost confirmation leaves the payee stuck, not short | witness found | simulation (steered) | scratch-LocalConfLostDarkW |
| Later layers leave earlier ones unchanged | holds | complete + bounded | LocalDirectOff, scratch-LocalPinned, scratch-LocalCarryPinned, scratch-LocalConfirmPinned, scratch-LocalConfirmNone |
| Under all ten attacks every party stays within −1..+1 (no one beats walk-away) | holds | bounded + simulation + argued | the ten LocalByz*/LocalCollude* configs |
| Coalitions net at most +1 | holds (3 instances) + argued | bounded + simulation | LocalColludePayeeW, LocalColludeUV, LocalColludePayerPayee |
| A false "my receive was released" makes the payee pay with nothing timed out; a refuser looks dead | witness found | simulation | scratch-LocalByzLaunder, scratch-LocalColludeLaunderUV, scratch-LocalByzPayerStuck |
| A double-signing payee leaves self-proving evidence; recovery puts the loss on it | witness found / holds | simulation / bounded | scratch-LocalByzBothFaces, LocalByzTerminusDouble |
| Payer+payee under L2a can only time the known overlift, not deepen it | holds | bounded + simulation | LocalColludePayerPayee, scratch-LocalByzTimedOverlift |
| L2a hide-commit leg; L2b attack leg | argued | — | — |
| Seek-then-sign, free schedules: a shortfall exists at every deadline spacing, bound on or off (two mechanisms: deadline strand + committed-give seek short) | fails | simulation + argued | scratch-LocalFallbackStrand, scratch-LocalFallbackWideStrand, scratch-LocalFallbackSeekShort, scratch-LocalFallbackDelayStrand, scratch-LocalFallbackDelaySeekShort |
| Seek-then-sign on duty-compliant timely schedules: nobody short at `Step >= Delay + 1` intact; the threshold bends to `Step >= (3·Delay + 1)/2` past a dark relay | holds (restricted schedules) / witnesses found | bounded (time-cut) + simulation (two steered) | LocalFallbackTimely, scratch-LocalFallbackTimelyRace, scratch-LocalFallbackSTRaceW, scratch-LocalFallbackSTDetourW |
| Seek-then-sign, one dark: free schedules keep C5 broken and the stuck trap; timely schedules restore containment and close the trap | fails / holds (restricted) | simulation (one steered) / bounded + simulation | LocalFallbackSilent, scratch-LocalFallbackSilent*, scratch-LocalFallbackRemoteShortW, LocalFallbackSilentTimely |
| Seek-then-sign, two dark: enclosed party even-but-locked; short only in bad schedules; timely argued whole | holds / witnesses found / argued | bounded + simulation (one steered) | scratch-LocalFallbackSilentTwo, scratch-LocalFallbackSilentTwoStuck, scratch-LocalFallbackTwoDarkShortW |
| Seek-then-sign, late payee: harm contained to its direct partner under the four duties; one seat further without the apply duty | holds (restricted) / witnesses found | bounded + simulation (both steered) | LocalFallbackLate, scratch-LocalFallbackLateShortW, scratch-LocalFallbackLateSlackW |
| Seek-then-sign wait: bounded by `Expire + Grace + Position·Step`; the payer can be freed while the route is undecided | witness found + arithmetic | simulation | scratch-LocalFallbackWideFreedBlind (+ scratch-LocalFallbackPrematureProbe, cited) |
| Seek-then-sign abuse: a withholding receiver nets exactly walk-away off its direct partner; early release self-harms; a live refuser looks dead | holds + witnesses found | bounded + simulation | LocalFallbackByz, scratch-LocalFallbackByzGain, scratch-LocalFallbackByzRefuser, scratch-LocalFallbackByzEarly, scratch-LocalFallbackByzEarlyChit |

**How it fails.**
- *L0 strand, no break* (scratch-LocalStrandProbe): deadline passes with the payee's commit in flight. B asks C;
  C signs the release on `{B,C}`. The commit arrives and ratifies C's give `{C,D}`. C ends at −1; no late proof revives it.
- *L0 remote short* (scratch-LocalRemoteShortBSW, 49 states, `⟨A,B,C,D,E⟩`, D dark): deadline passes, E undecided.
  D, E and B release `{C,D}`, `{D,E}`, `{A,B}`. E commits; `{B,C}`, never released, ratifies. B is −1, two seats from D.
- *L0 stuck give* (scratch-LocalStuckGiveBS): C signs away its receipt; its give `{C,D}` stays pending; only D can
  release it, and D is dark. C can never free it.
- *L1 unordered payer escape* (scratch-LocalCarriedUnorderedStart): with ordering off, a token from elsewhere lets
  payer A release its own give `{A,B}` though B never released it.
- *L2a overlift* (scratch-LocalOverliftProbe, 60 states): C's give `{C,D}` released, freeing credit; lift2 reuses it;
  the confirmation reaches D; D re-asserts `{C,D}`. Honest C holds 2 against a limit of 1.
- *L2b ship loss* (scratch-LocalShipLossProbe, 41 states): D holds the confirmation (ships); `{C,D}` is committed,
  then C carries a release onto it. D ends one payment short, for good; +1 rests at B.
- *Confirmation not proof* (scratch-LocalConfirmRemoteN5): it stands while middle tally `{C,D}` is released. *Ring*
  (scratch-LocalConfirmWrapRelease): wrap tally `{E,A}` released, so A carries onto its own confirmed give.

**Lift-model statements.**
- C5 — contradicted under L0 when receivers sign without first seeking the same release toward the payee (remote
  short); not reached under `SeekFirst`; held under L1 at rest, but only because the payee is exempt as sink.
- C3/C4 — held: direct-partner short witnessed and within the accepted tally risk.
- C9 — held: silence, refusal and outage look the same; only the double-sign proves itself.
- C11 — ambiguous: grace narrows but never closes the race; all-honest tallies do not all settle alike under L0.
- C2 — held for the double-sign (recovery onto the offender); laundering provable only by a chain audit.
- C12/C13 — held: dropout and lost confirmation harm the dropper; a raced commit arrives but moves nothing.
- C8 — ambiguous: a committed lift can leave released tallies worth nothing (release outranks commit).
- C6/C7 — argued: one voter, so no majority to capture; the payee bears its own forfeit.
- R5 — held: with no direct path the payer learns nothing (complete search).
- R26/R27 — held: closing link routes the commit around a hiding relay; tokens re-gossip like commits.
- R22, R30, R31 — cited (convergence, freeing credit, append-only ledger), but see Caveats on numbering.
- H1 — the release frees credit; L2a re-takes it (`BoundL + 1`); reasoning where it touches goods.

**Caveats.**
- **The notes' middle rule — seek first, sign anyway after a per-position deadline — is now modelled and run
  (§ 13.48972).** The answer splits on the schedule set. On free schedules **no deadline spacing helps**: a
  shortfall exists at every `Step`, delivery bound on or off, by two mechanisms — the deadline-arm strand (a vote is
  never clock-gated, so no spacing outruns an unmade decision) and the **committed-give seek short**, a timing-free
  hazard inside the rule's own seek arm (the "or committed" licence reads the shared record while the commit
  evidence is still in flight; the fix — no release while your own give is ratified — is modelled in the timely
  wrapper). So "L0 breaks C5" **stands for the rule as written** on free schedules. The shorts close only on
  **duty-compliant timely schedules** (decide by Expire, answer by your deadline, forward promptly, + the seek-arm
  fix, + the delivery bound) at `Step >= Delay + 1` intact — bent to `Step >= (3·Delay + 1)/2` past a dark relay —
  and those greens are restricted-schedule, time-cut + simulation claims, never complete searches. `SeekFirst`'s
  own "short unreachable" remains a bounded holding-set verdict, never probe-checked.
- Only `LocalDirectOff` (3 nodes) is a complete search. All else is bounded (depth 11–17) + simulation.
- Five deep witnesses needed steered generators (restriction-only). L1 containment and L2a "everyone even" are rest laws; rests where a dark receiver can't re-assert are read from traces.
- No attack config ran on L0; all are L1 or L2a. The capstone's L0 column (walk-away ceiling, laundering) and
  body line 864 ("positive in every L0/L1 attack config") stretch the L1 runs onto L0.
- "A silent payee still strands the lift" (capstone) is cited from payee-decides, not run here. L1's own hide-commit
  run shows releases fire and the wave unwinds to the payee, so the strand is in knowledge, not credit.
- The detailed records once used "upstream" for toward the payer, the opposite of the developer's notes; they now say
  "toward the payer" / "payer side" (and "payee" likewise).
- R22, R30, R31 are used in senses that don't match `docs/lift-model.md` (silence→void; keep asking; circular path).
- Ticket asks not answered: skew beyond grace (only Grace 0/1 run); temporary vs permanent break (crashes are
  permanent); "every tally ends alike" when all honest (strand implies no, not stated); "terminus signs late" (only via
  hide-and-reveal); "guilty party gains nothing" (shown ≤ +1 walk-away, not zero); R20, R25, R28, R29, R32 not discussed.
- `OverliftShapeL` could break via a void→re-commit flip with a double-voting voter and lift2 armed; no config arms both.

## Configurations

  The 13.48961/13.48962/13.48963 **local-lift module** (`Local.tla`, `EXTENDS Recovery`)
  models layers L0–L2 of
  the local-lift candidate (plan 13.4896): the payee the **only** outcome signer, plus a
  **two-party timeout release** — a three-kind append-only per-tally chit `rel`
  (`orig` / `release` / `reassert`, the `Silence.tla` ledger shape with the **opposite
  ranking**: `RuleEffectL == HasOrigL ∧ ¬HasReleaseL` — release wins, a late commit never
  revives a released tally, which is `RecoveryDoubleReverse`'s rule renamed; that opposition
  is why this extends `Recovery` directly, not `Silence`), the release action
  (`SignRelease`: only the tally's **receiver**, past `Expire + Grace`, on a still-unratified
  tally, not itself holding the commit proof; no wave order — releases are independent
  two-party acts), and the optional honest ordering `SeekFirst` (a receiver may release its
  giver only once its own give-tally is released or committed).  `reassert` is in the kind
  set but never produced in L0 or L1 (the L2a re-assertion below is its only producer).
  **Layer L1 (13.48962), the carried release**, lives in the same module behind two
  overridable definitions (`CarriedRelease` / `CarryOrdered`, default FALSE/TRUE — the
  `Recovery.Nominator` precedent, so no L0 `.cfg` changes): `CarryRelease` (rule 5+ — a
  party that has SEEN a release on its own receive-tally appends a giver-signed release to
  its own give-tally unilaterally and queues a token to its partner) plus a held-visibility
  token layer (`rheld`/`rnet`, `SeenRelsL = chits-you-signed ∪ tokens-delivered`; every
  carry-licence read goes through it, never god's-eye — the `PayeeReferee` receipt NOTE
  done right this time) and the re-gossip pair `PushReleaseL`/`DeliverReleaseL` (Push /
  Deliver's shape on the release layer).  Configs (see below: *13.48961 local lift —
  L0* and *13.48962 local lift — L1*):
  - `LocalConverge` — all-honest payee-decides base `⟨A,B,C,D⟩`, clock live
    (`Expire 1 + Grace 0 < TimeLimit 2`): convergence, the release/commit race, the skew
    strand; `LocalEarlyVoid` (a probe cfg over it) is the payee's early-void ending.
  - `LocalBreakSilent` / `LocalTwoBreaks` — one break `⟨A,B,C,D,E⟩` (`Crashed = {D}`) and
    two (`{B, D}`, honest C isolated between them): who is short, and what stays locked.
  - `LocalDropAfterRelease` — the party that both signs and gets a release (`Crashed = {B}`)
    goes dark on either side of its own release: which stranding is repairable.
  - `LocalCircular` — the ring `⟨A,B,C,D,E⟩`, originator = payee: the harm is
    route-shape-independent.
  - `LocalDirectOff` — the payee→payer direct channel OFF (`OffSpec`: directional push back
    along the route, no closing-link edge): the payer stranded on knowledge AND capacity.
  - `LocalBreakSilentWitness` / `LocalTwoBreaksWitness` — scratch-only steered witness
    generators for the two deep short endings (the `SilenceTwoCutsWitness` technique;
    never verdict carriers).
  - **L1 (carried release)**: `LocalCarriedPayee` — the all-honest carried base
    (`LocalConverge` constants, carry armed; also the carrier for the five L1 vacuity
    probes and the `CarryOrdered = FALSE` sweep legs); `LocalCarriedConverge` /
    `LocalCarriedTwoBreaks` — one break and two, carry armed (the direct contrasts to
    `LocalBreakSilent` / `LocalTwoBreaks`: who the wave repairs, where the loss parks);
    `LocalCarriedDropMid` — the carrier drops mid-wave (does the handoff survive?);
    `LocalCarriedCircular` — the ring with **no** crash (deliberate deviation from
    `LocalCircular`: isolates the wrap-around; commits the rest law `RingCarriedEvenL`);
    `LocalCarriedDropMidWitness` — scratch-only steered generator for the
    loss-ends-at-the-dropout ending.

  **Layer L2 (13.48963), the confirmation**, same module, three more overridable
  definitions — `ConfirmRace ∈ {"none","L2a","L2b"}` (default `"none"`, which keeps every
  L0/L1 config byte-identical), `AllowLift2L` (default FALSE) and `BoundL` (the
  per-partner credit limit, 1) — and four more variables, all frozen with the switches
  off: `conf` (the payer's one-bit signed confirmation, rule 6 — `SignConfirm` enabled
  only once the payer's own give-tally is orig-good with no release), `cheld`/`cnet` (the
  confirmation's held-visibility transport, `PushConfL`/`DeliverConfL` —
  `SeenConfL(n) = signed-by-n ∨ delivered-to-n`, never god's-eye), and `lift2` (the
  abstract capacity reuser: `SilenceOverlift.tla`'s H1 layer adapted — derived
  `Exposure1L`/`Exposure2L`/`ReservedL` against `BoundL`, honest-discipline guards on both
  promise arms).  `ConfirmRace = "L2a"` arms `ReassertL` — a receiver that has SEEN the
  confirmation re-asserts its released-but-ratified receive-tally, producing the ledger's
  third kind (`RuleEffectL` gains the `∨ HasReassertL` arm: confirmation outranks release
  outranks unconfirmed commit); `"L2b"` arms the confirmation as **value-inert**
  information (the L0/L1 release-wins ranking stands).  Configs (see below:
  *13.48963 local lift — L2*):
  - `LocalConfirmPaid` — the all-honest L2a base (`LocalCarriedPayee` constants + the
    confirmation; also the carrier for most L2 vacuity probes, the `"none"` byte-identity
    twin and the `Grace 1` boundary leg); `LocalConfirmRaceA` / `LocalConfirmRaceB` — the
    **comparison pair**: same constants, `lift2` armed, one per resolution (L2a pays in
    overlift, L2b in ship loss); `LocalConfirmPartial` — one break `⟨A,B,C,D,E⟩`
    (`Crashed = {D}`, plus the `{A}` lost-confirmation leg): the confirmation-race resting
    states; `LocalConfirmN5` — five nodes all honest (the remote clash);
    `LocalConfirmCircular` — the ring (the polyline shield's deliberate counterexample);
    `LocalConfLostWitness` / `LocalBlindConfirmWitness` — scratch-only steered witness
    generators (never verdict carriers).

  **The adversarial layer (13.48964)**, same module: five more overridable switches,
  default FALSE (`ByzQuietCommitOn` / `ByzEarlyReleaseOn` / `ByzFalseCarryOn` /
  `ByzBlindConfirmOn` / `ByzReassertOn`), arming five switch-gated byzantine actions
  (`ByzQuietVote` — sign C into your own held set, broadcast nothing; `ByzEarlyRelease` —
  the false "it timed out"; `ByzFalseCarry` — an ungrounded giver-signed carried release;
  `ByzBlindConfirm` — the rule-6 confirmation with no edge guard; `ByzReassert` — the
  byz-timed re-assertion, which *carries* its licensing confirmation to the tally's giver
  — see the carriage NOTE at `ReassertL`).  Guards model only what the direct partner can
  verify on the shared two-party record (form: whose signature, is the tally ratified, is
  the chit single); the unverifiable licence guards are dropped, and that unverifiability
  is itself a finding (C9).  Withholding needs no action at all — Push/Deliver are
  optional, and every honest duty is honesty-gated, so a byzantine node simply *lacks*
  it.  A value layer over the ledger (`BalA`, = `BalL` wherever recovery is quiet, with
  the **tested** cross-licence ranking: a recovery chit outranks everything on its tally,
  reassert included — reported, not decided), the structural walk-away ceiling
  `UnitRangeA` (`BalA ∈ −1..1` in every reachable state), rest laws with the honest
  carve-out (`CarryRestA`, `CarriedContainmentA`, `RingCarriedEvenA`, `RecoveredEvenA`)
  and the attack-reachability probes (`ProbeNoByzChitA`, `ProbeNoLaunderA`,
  `ProbeNoBothFacesA`, `ProbeNoFullRecovA`, `ProbeNoStuckLiveRefuserA`,
  `ProbeNoCleanUnshippedA`, `ProbeNoByzTimedOverliftA`).  Configs — seven single-cheat /
  one-coalition wrappers plus three collusion/circular wrappers, each pinning its
  topology, `ByzNbhd` and (honestly) `RemoteEdges`, with per-instance coalition ceilings
  defined in the wrapper (see below: *13.48964 local lift — adversarial*):
  `LocalByzHideCommit`, `LocalByzRelayHide`, `LocalByzFalseSilent`,
  `LocalByzRefuseRelease`, `LocalByzNoConfirm`, `LocalByzTerminusDouble`,
  `LocalColludePayeeW`, `LocalColludeUV`, `LocalColludePayerPayee`, `LocalByzCircular`.

---

*The sections below are the detailed records written with each run.*

## 13.48961 local lift — L0 (two-party release): release outranks commit, the race, and who hangs on a silent receiver

The first layer of the local-lift study (plan 13.4896, body preserved in git as
`13.4896-tallynet-formal-local-lift.md`, commit `65fca8a`). The candidate under test — a
candidate, not a decision — asks whether a lift can be reduced to **local realities**: what
each party decides for itself (the payee alone signs the outcome — rule 1; it may void
early), the rights it has with its *direct* partners (commit propagates payee→payer, void
payer→payee — rules 2–3), and a **timeout release** (rule 5): past the deadline plus a
grace period, the giver of a still-pending tally may ask its receiver to sign a release
chit — the tally then moves no value, and a commit arriving *later* does **not** revive it
(release outranks commit — the exact opposite of § 13.48951's commit-outranks-timeout,
which is why `Local.tla` extends `Recovery` and builds a fresh ledger rather than reusing
`Silence.tla`). L0 pins the release as strictly **two-party**: only the receiver's
signature releases, so a silent receiver means no release, ever. The carried release (L1),
the originator's confirmation and its race (L2), cheating and collusion (adversarial), and
the cross-design writeup are the sibling tickets.

**Mechanism** (`Local.tla` EXTENDS `Recovery`; module-list entry above). One new variable,
the per-tally chit ledger `rel` (`orig` / `release` / `reassert`, append-only, `Len <= 2`
typed but in fact `<= 1` in every L0 state). `SignRelease(n)` is the new action — its
guards are the whole licence: `n = Receiver(e)` (two-party), `now >= Expire + Grace` (the
C11 bounded-skew window; `Grace` adds no state, it only gates within the clock range),
`edge[e] # "commit"`, one release per tally, `Classify(held[n]) # "commit"` (the duty's
"produce the commit" arm: a receiver *holding* the proof ratifies instead of signing away
its own receipt — a proof merely in flight does not block, which is the race), and the
optional `SeekFirstOK`. `FinalizeL`/`RefinalizeL` append `orig` **iff no release is
present** — a commit landing on a released tally appends *nothing*: the ledger's silence is
the ranking, the `edge` variable still records the ratification, and that is exactly where
the ledger net `BalL` and the release-blind digest `BalCP` part ways. Consequences checked
rather than assumed: release and ratification never share a tally
(`ReleaseCommitExclusiveL` — holds by construction), `HasOrigL ⟺ committed-with-no-release`
(`LedgerCommitConsistentL`), every release the receiver's (`ReleaseByReceiverL`), ledger
append-only, each kind at most once, no reassert ever. Recovery's equivocation layer stays
structurally dead in every L0 config (`RecoveryEnabled = FALSE`, pinned by `RecovInertL`;
how the release and equivocation licences *rank* is deliberately left to the adversarial
sibling). Every inherited action is wrapped `UNCHANGED rel` (the add-a-variable trap;
`scratch-LocalPinned.cfg` is the regression). No `ExploreFrontier`: `SignRelease` and
commit-wins `Refinalize` stay live after every node has decided, and the space is bounded
by the finite signature set + `TimeLimit` alone.

All runs TLC 2026.12.08, 4 workers, `-fpmem 0.5`, local-disk `-metadir` under
`/var/tmp/tlc` (deleted after recording); "bounded" is a BFS chunk stopped on a 4-minute
timer with the frontier depth noted, "sim" a `-simulate -depth 80` sweep stopped on a
2-minute timer (`-depth 60` for the two steered witness generators). **NO VIOLATION
anywhere except the deliberate witnesses, each recorded as expected.** Holding set (every
committed cfg): INVARIANTS `TypeInvariantL`, `ConvergesL`, `LedgerCommitConsistentL`,
`KindOnceL`, `NoReassertL`, `ReleaseCommitExclusiveL`, `ReleaseByReceiverL`, `RecovInertL`,
`OneUnitFloorL`, `SettledNoHonestShortL`, `VoidEndEvenL`, `Atomicity`, `EdgeAtomicity`,
`VoidSafety`; PROPERTIES `RecoveryStable`, `CommitStable`, `LedgerAppendOnlyL`
(`LocalDirectOff` adds `PayerStrandedOff`).

| Config | Shape | Outcome | Run stats |
|---|---|---|---|
| `LocalConverge` | all-honest base `⟨A,B,C,D⟩`, `Voters = {D}`, 1/1, commit-wins, `Expire 1 + Grace 0 < TimeLimit 2` | **no violation** of the full holding set | bounded (27.9 M gen / 5.46 M distinct, depth 16) + sim (3.10 M / 34.7 k traces) |
| `scratch-LocalReleaseProbe` | `ProbeNoReleaseL`, deliberately FALSE | **VIOLATED** — a release really attaches | sim, 158 states / 22 traces, <1 s |
| `scratch-LocalReleaseWaveProbe` | `ProbeNoReleaseWaveL`, FALSE | **VIOLATED** — two tallies released: the ask moves a hop (each release still an independent two-party act) | sim, 351 / 26, <1 s |
| `scratch-LocalCommitProbe` | `ProbeNoCommitL`, FALSE | **VIOLATED** — the lift can complete at all | sim, 4.9 k / 56, <1 s |
| `scratch-LocalRaceProbe` | `ProbeNoCommitAfterReleaseL`, FALSE | **VIOLATED** — **the race**: a tally released first, ratified after (edge commit, ledger released, value 0) | sim, 5.2 k / 57, <1 s |
| `scratch-LocalDigestProbe` | `ProbeDigestsAgreeL`, FALSE | **VIOLATED** — `BalL ≠ BalCP` on the raced tally: a release-blind reader would move the killed value — **the ranking is load-bearing** | sim, 21.8 k / 248, <1 s |
| `scratch-LocalStrandProbe` | `ProbeNoStrandL`, FALSE | **VIOLATED** — **the L0 harm, skew alone** (finding 3): an honest intermediary short with its receive released, no break, no byzantine party | sim, 41.9 k / 466, <1 s |
| `LocalEarlyVoid` | `ProbeNoVoidEndL`, FALSE (over `LocalConverge.tla`) | **VIOLATED** — the payee's early NC voids every tally; `VoidEndEvenL` (green in the committed run) says that ending leaves everyone exactly even | sim, 1.4 k / 21, <1 s |
| `scratch-LocalCleanEndProbe` | `ProbeNoCleanEndL` (`~AllCommittedCleanL`), FALSE (over `LocalConverge.tla`) | **VIOLATED** — the clean all-committed-no-release ending is reachable, so the headline `SettledNoHonestShortL` (green in the committed run) is **non-vacuous** — the commit-ending partner of `LocalEarlyVoid`/`VoidEndEvenL` | sim, <1 s |
| `scratch-LocalGrace1` | `Grace = 1`: the window opens at exactly `Expire + Grace = TimeLimit` | **VIOLATED** (`ProbeNoCommitAfterReleaseL`) — the race is reachable **at the latest possible release instant**: Grace narrows the window, it cannot close it | sim, 4.1 k / 50, <1 s |
| `scratch-LocalSeek` | `SeekFirst = TRUE` leg | **all HOLD** — full holding set + `SeekOrderedL` (every release's signer already had its own give dealt with) | bounded (25.0 M / 5.64 M, depth 16) |
| `scratch-LocalSeekReleaseProbe` | `ProbeNoReleaseWaveL` under `SeekFirst = TRUE`, FALSE | **VIOLATED** — releases reachable (payee-side first) under the ordering: the Seek green is non-vacuous | sim, 1.6 k / 66, <1 s |
| `scratch-LocalPinned` | add-a-variable regression: `ReleaseEnabled = FALSE` | **all HOLD** — `ProbeNoReleaseL` positively, both consistency invariants, `LedgerAppendOnlyL`: every wrapped action pins `recov` **and** `rel` | bounded (36.8 M / 8.31 M, depth 17) |
| `LocalBreakSilent` | one break: `⟨A,B,C,D,E⟩`, `Voters = {E}`, `Crashed = {D}` (one seat from the payee) | **no violation** of the full holding set | bounded (24.6 M / 4.80 M, depth 14) + sim (2.47 M / 31.3 k) |
| `scratch-LocalDirectShortBS` | `ProbeNoDirectShortBS`, FALSE | **VIOLATED** — C short, the silence a **direct partner** (C3/C4): receive `{B,C}` released, give `{C,D}` ratified, D dark | sim, 76.4 k / 972, 2 s |
| `scratch-LocalRemoteShortBSW` | `ProbeNoRemoteShortBS` via the **steered generator** `LocalBreakSilentWitness` | **VIOLATED** — B short, the silence **remote** (C5 broken at the value layer; finding 4's 49-state trace).  Unsteered, the witness was NOT found: sim 15.5 M states / 196 k traces (180 s) and BFS 94.6 M / 17.3 M to depth 15 (7 min) both came up empty — the ordering is deep (~depth 24), not absent | steered sim, 3.29 M / 22.2 k, 18 s |
| `scratch-LocalStuckGiveBS` | `ProbeNoStuckGiveBS`, FALSE | **VIOLATED** — **the trap held open**: C surrendered its receipt while its give `{C,D}` sits pending, window open, its only releaser dark | sim, 382 / 11, <1 s |
| `scratch-LocalSeekBS` | `SeekFirst = TRUE` over the one-break config | **all HOLD** — incl. `ProbeNoStuckGiveBS` **as a positive invariant**: the free-mode trap state is unreachable under the ordering (finding 9) | bounded (26.9 M / 6.13 M, depth 15) |
| `LocalTwoBreaks` | two breaks: `Crashed = {B, D}`, honest C isolated | **no violation** of the full holding set | bounded (25.4 M / 5.03 M, depth 13) + sim (2.80 M / 76.9 k) |
| `scratch-LocalIsolatedShortTBW` | `ProbeNoIsolatedShortTB` via the steered generator `LocalTwoBreaksWitness` | **VIOLATED** — C short with both partners dark: unrepairable (no reassert, no live peer).  Unsteered sim: 18.0 M / 496 k (150 s), no hit | steered sim, 427 k / 2.9 k, 3 s |
| `scratch-LocalIsolatedStuckTB` | `ProbeNoIsolatedStuckTB`, FALSE | **VIOLATED** — the locked ending: outer tallies released, C even, its give `{C,D}` locked for good; its receive `{B,C}` stays its own to surrender | sim, 2.8 k / 70, <1 s |
| `LocalDropAfterRelease` | `⟨A,B,C,D⟩`, `Crashed = {B}` — the party that both signs and gets a release | **no violation** of the full holding set | bounded (28.5 M / 5.75 M, depth 15) + sim (3.21 M / 70.2 k) |
| `scratch-LocalFreedThenDarkDR` | `ProbeNoFreedThenDarkDR`, FALSE | **VIOLATED** — B freed on its give, then dark: A's tally `{A,B}` unreleasable **forever** | sim, 214 / 6, <1 s |
| `scratch-LocalSignedThenDarkDR` | `ProbeNoSignedThenDarkDR`, FALSE | **VIOLATED** — the repairable mirror: B signed A's release then went dark; live C remains `{B,C}`'s releaser | sim, 1.1 k / 27, <1 s |
| `LocalCircular` | ring `⟨A,B,C,D,E⟩`, originator A = payee = sole voter, `Crashed = {C}`, wrap edge `{E,A}` a tally | **no violation** of the full holding set (ring `Intended` = 0 for everyone) | bounded (22.5 M / 4.37 M, depth 13) + sim (2.05 M / 26.1 k) |
| `scratch-LocalCircularStrand` | generic `ProbeNoStrandL` on the ring | **VIOLATED** — a ring member short with its receive released: the harm is **route-shape-independent** | sim, 188 k / 2.4 k, 4 s |
| `LocalDirectOff` | `⟨A,B,C⟩`, `Voters = {C}`, `Crashed = {B}`, directional push only (`OffSpec`), **no payee→payer edge** | **no violation — EXHAUSTIVE**, incl. `PayerStrandedOff` (B dark without a deciding block ⇒ A never holds one, commit **or** void) | **exhaustive** (6.10 M gen / 894 k distinct, full depth 30, 41 s) + sim (4.13 M / 294 k) |
| `scratch-LocalPayerOutcomeOff` | `ProbeNoPayerOutcomeOff`, FALSE | **VIOLATED** — the intact contrast: with B relaying, A does obtain the outcome back along the route | sim, 1.7 k / 129, <1 s |
| `scratch-LocalFreedStrandedOff` | `ProbeNoFreedStrandedOff`, FALSE | **VIOLATED** — A freed by B's release yet never learning the outcome: **capacity repaired, knowledge not** | sim, 217 / 19, <1 s |
| `scratch-LocalLockedStrandedOff` | `ProbeNoLockedStrandedOff`, FALSE | **VIOLATED** — B dark before signing: A stuck on knowledge **and** capacity, repairable by nobody alive | sim, 49 / 11, <1 s |

**1. Convergence and ledger discipline (R22) — green.** `ConvergesL` holds in every
reachable state of every config: a tally's value is a function of (edge status, release
presence) alone, whatever order the evidence landed in — anyone replaying the append-only
shared records computes the same nets, the reconnection-safety claim § 13.48951 made for
the silence rule carried to the opposite ranking. The structure under it is pinned the same
way (exclusivity, consistency, kind-once, receiver-only — table above), and the ranking is
*load-bearing*, not a bookkeeping nicety: on the released-then-committed tally the ledger
net `BalL` and the release-blind digest `BalCP` genuinely diverge
(`scratch-LocalDigestProbe`) — a reader that ignores releases would move value the release
killed.

**2. The race (C11) — Grace narrows the window, it cannot close it (run).** `Vote` is
deliberately not clock-guarded (the bounded-skew abstraction), so a commit *in flight* when
the release window opens can always ratify afterwards: witnessed at `Grace = 0`
(`scratch-LocalRaceProbe`) and at the **latest possible release instant** (`Grace = 1`,
window opening exactly at `TimeLimit` — `scratch-LocalGrace1`). The raced tally ends edge
committed, ledger released, value dead. This is the rule's standing cost, reported not
fixed: any party pondering a release is betting the proof is *not* already on the wire.

**3. The strand — the L0 harm needs no break and no cheat (run,
`scratch-LocalStrandProbe`).** In plain words: the deadline passes with the payee's
decision still in flight; honest C, asked by its giver B, signs the release on its
*receive* tally `{B,C}` — surrendering its own receipt; the commit set then arrives anyway
and ratifies C's *give* tally `{C,D}`. C ends at `BalL = −1` with the receipt signed away,
and — release outranks commit — **no late proof can ever revive it**: short, final. Skew
alone produces this on the all-honest base. The probe deliberately conditions on the
released receive: an intermediary merely waiting for a proof from the payee side (payee-side
committed first) is Recovery's admitted *transient*, which heals when the proof arrives —
that is NOT this. Contrast § 13.48951: under the silence rule exactly this state heals by
re-assertion; under L0's ranking it is the permanent loss the rule trades for its finality.

**4. One break — the shortfall reaches a REMOTE party: C5 is broken at the value layer
(run, steered witness).** With one silence D a seat from the payee (`LocalBreakSilent`):
the *direct*-partner short (C3/C4 — the risk a partner accepted on its own tally) is
witnessed at trivial depth, but so is the **remote** one, and that is the headline. The
49-state trace (`scratch-LocalRemoteShortBSW`): every promise circulates; the clock passes
the deadline with the payee E's vote still unmade; the receivers D, E and B each answer
their givers' asks — `{C,D}`, `{D,E}`, `{A,B}` all released; E then votes commit after all,
the set circulates over the closing link `⟨E,A⟩`, and **every edge ratifies** — three
raced tallies move nothing, but `{B,C}`, never released, moves value. End state: B at −1
(give ratified, receipt signed away), C at +1, D dark — **the harm landed two seats from
the silence, on a party with no tally to the silent node**. Delay anywhere turns honest
releases elsewhere into losses, and the break only pins the result permanent. Contrast the
containment principle (C5, design.md principle 5) and § 13.48952, where the silence rule's
re-assertion heals every such shape: under L0 the two-party release **breaks C5**. Also
witnessed: **the trap** (`scratch-LocalStuckGiveBS`) — C surrendered its receipt while its
own give `{C,D}` sits pending with its only possible releaser dark: a party can always
surrender its *receipts*, it can never free its own *gives*. That asymmetry is the shape of
everything below.

**5. Two breaks — the isolated party, short or locked (run).** Honest C between two
silences (`LocalTwoBreaks`): the **short** ending (receive released, give ratified, both
partners dark — `scratch-LocalIsolatedShortTBW`, steered) is permanent on two independent
grounds: no reassert exists, and C's held set can never grow (its only peers are down). The
**locked** ending (`scratch-LocalIsolatedStuckTB`): both outer tallies released — B freed A
before going dark, E freed D — C exactly even, and C's give `{C,D}` unreleasable for good,
while its receive `{B,C}` remains its own to surrender at any time. C loses nothing but
carries dead reserved capacity (H1) on the give side forever.

**6. Partial failure around the release — which stranding is repairable (run).**
`LocalDropAfterRelease` (`Crashed = {B}`, the party that both signs and gets releases):
**freed-then-dark** (`scratch-LocalFreedThenDarkDR`) — C releases B's give, B walks away
whole and goes dark, and A — who did nothing, and whose partner lost nothing — is left with
`{A,B}` unreleasable forever. **Signed-then-dark** (`scratch-LocalSignedThenDarkDR`) is the
mirror and is *repairable*: B freed A before going dark, and B's own give `{B,C}` stays
releasable by the live C. In L0 nothing "passes on": a release helps exactly one giver,
once. The unrepairable direction is precisely what L1's carried release exists to address —
the asymmetry to test there. **Modelling boundary (stated, not checked):** `rel` is a
shared per-tally record (the `edge` precedent), so "receiver signs, then crashes *before
the giver sees it*" is not representable — signature and mutual visibility are one atomic
step; what the config does explore is every ordering of sign/crash/ratify across
*different* tallies. A signature-delivery treatment needs the held-layer release first
(flagged for L1, where the release must travel).

**7. Circular — the harm is route-shape-independent (run).** On the ring
(`LocalCircular`, originator = payee = sole voter, wrap edge `{E,A}` a real tally —
`RIdx = Pos(Giver)+1` uniform, the `RecoveryCircular` wrap note) everyone's `Intended` is
0, and the *generic* `ProbeNoStrandL` is violated as-is (`scratch-LocalCircularStrand`): a
ring member whose receive was released while its give ratified ends short exactly as a
polyline intermediary does. Nothing about rule 5's failure modes is special to payments.

**8. The direct channel off (open choice (b), R5/R31) — the payer learns NOTHING, commit
or void, and the release does not help it learn (run, exhaustive).** `LocalDirectOff`
replaces the broadcast gossip with directional push back along the route and **removes the
payee→payer edge** (`REdgesOff`; `SettlementDelivery.DPush`'s shape inline — the module
cannot be co-extended past the Settlement diamond — with `ContactPoints`/`Pull`
deliberately absent: the committed no-help tier). The model is small enough to finish:
**`PayerStrandedOff` holds over the complete state space** (894 k states, depth 30) — once
the interior B is dark without itself holding a deciding block, the payer A never obtains
one, **commit or void**: the plan's "do payer-side parties learn of a void without the
direct channel?" is answered **no** by the same stranding as the commit case (the
soundness argument is LinearSilent's, re-derived in the module header for both outcomes
under the live clock: every outcome needs a payee signature, and every path for one runs
through B; unlike LinearSilent this leg has releases and the deadline NC live, so it is
its own model, not a citation — the shared parts are the geometry pins and the argument's
shape). What the release adds is the finding: **knowledge and capacity part ways**. A freed
by B's release yet never learning the outcome (`scratch-LocalFreedStrandedOff` — capacity
repaired, knowledge not); A stuck on **both** when B goes dark before signing
(`scratch-LocalLockedStrandedOff` — and with the channel off, nobody alive can repair
either). The intact contrast (`scratch-LocalPayerOutcomeOff`) pins that the stranding is
the silence, not an unreachable result. R5's rescue (a contact point) is the delivery
study's answer (§ 13.47/13.48) and is deliberately not armed here.

**9. SeekFirst — the honest ordering converts "short" into "stuck" (run + argument).**
With the "first seek the same release toward the payee" duty armed (`SeekFirst = TRUE`), a
receiver may release its giver only once its own give is released or committed; the full
holding set still holds and the order is pinned payee→payer (`scratch-LocalSeek` +
`SeekOrderedL`; non-vacuous by `scratch-LocalSeekReleaseProbe`). Over the one-break config
the free-mode trap state — receipt surrendered while the give sits locked — is
**unreachable**: `scratch-LocalSeekBS` checks `ProbeNoStuckGiveBS` *as a positive
invariant* and it holds (bounded, depth 15; the free-mode witness sat at trivial depth, 382
sim states). It also holds by argument: at sign time the gate requires the give released or
committed, releases are append-only and commits permanent, so the gate cannot be un-met in
any later state. The price is the conversion: while a dark receiver keeps one give pending,
**nobody payer-side of it may release at all** — the silence's lock spreads route-wide as
reserved capacity (H1) instead of landing on one party as a loss. Ordering trades "V short"
for "everyone payer-side stuck", it does not remove the harm.

**10. The early void (open choice (a)) — clean (run).** The payee's deadline NC before any
C ends the lift: every tally voids (`LocalEarlyVoid` witness) and that ending leaves every
party exactly even (`VoidEndEvenL`, green in every committed run — it also covers a
released tally that later voids: both are value-inert). Rule 1's early-void option costs
nobody anything at the value layer; what it costs at the *knowledge* layer with the channel
off is finding 8.

**11. Blame (C9) — argument, grounded in the runs.** At the signature layer a receiver
that *hides* and one that is *dead* produce the identical observable: no release, no
commit, a passed deadline. The ledger records who **did** act (`by` on every chit), so a
signed release is attributable evidence of cooperation — but absence of one proves nothing
against anyone (C9: silence and outage are indistinguishable; a timed-out lift is never
known dead — C13's face here is that the raced commit *does* still arrive and ratify, it
just moves nothing). L0 therefore has no blame story for the stuck-give trap: the giver
locked by a silent receiver cannot even demonstrate the silence. What evidence a *carried*
release or a confirmation adds is the L1/L2 siblings' question.

**Scope notes (the siblings).** Deliberately not asked here: the carried release — a
signed release voiding a give-tally unilaterally, the candidate repair for findings 4–6's
unrepairable strandings (`-l1`); the originator's confirmation and the L2a/L2b race
(`-confirm`); cheating alone, collusion and the blame ledger under malice (`-adversarial`
— including how the release licence ranks against Recovery's equivocation licence, flagged
in the module at `AttachRecoveryL`); and the cross-design side-by-side with the silence
rule and the timekeeper (`-writeup` — this section deliberately does not touch the
§ 13.4895 comparison table). All L0 verdicts here are bounded + sim except `LocalDirectOff`
(exhaustive) and the sub-second probe witnesses; the two steered witnesses are genuine
reachable states of their unsteered specs (restriction only removes behaviours — soundness
argument in each witness module's header).

**Mechanism added — RULE 5 FALLBACK, the seek-then-sign release (13.4897).** A third
release behaviour now lives in the same module behind one overridable switch `SeekFallback`
(default FALSE, so every pre-existing config is byte-identical), the rule as the
developer's notes describe it: a receiver first *seeks* the same release toward the payee,
and need not wait on the clock if that succeeds — the moment its own give-tallies are all
released or committed (`OwnGivesDoneL(n)`) it may sign at once — but past a **per-tally**
deadline it signs regardless. The deadline is
`ReleaseTimeL(e) = Expire + Grace + PositionL(e) * Step`, where
`PositionL(e) = RIdx(PayeeEdgeL) - RIdx(e)` counts the hops a tally sits from the payee
(the payee's own receive-tally is position 0, rising toward the payer), so a tally nearer
the payer opens later and its receiver has time to finish asking payee-ward before it must
answer payer-ward; `Step = 0` collapses every deadline back to the flat `Expire + Grace`
gate. The flat and the fallback gates share one definition, `ReleaseWindowOK(n, e)`
(fallback arm `OwnGivesDoneL(n) \/ now >= ReleaseTimeL(e)`, non-fallback arm the old
`now >= Expire + Grace /\ SeekFirstOK(n)` verbatim), evaluated inside `SignRelease`'s
`\E e` so the per-tally deadline can read `e`. Fallback and the strict flat ordering
`SeekFirst` are **separate modes**: a fallback config sets `SeekFirst = FALSE`, and
`ASSUME ~(SeekFallback /\ SeekFirst)` rejects both at once (the seek is intrinsic to the
fallback gate — stacking the strict ordering on top is not a configuration the study
means). The duty — an honest live receiver past `ReleaseTimeL(e)`, holding no commit
proof, on an unsettled unreleased tally MUST sign — is argued in the module header, not
checked: this is a safety model with no fairness, and an honest node that withholds there
is behaving byzantinely (already covered by scheduling freedom), so it is not modelled as a
new action.

**Validation (all 2026-12-09, same jar/machine; no violation except the deliberate
witnesses).** New wrapper `LocalFallback` (`LocalConverge` constants, `SeekFallback` TRUE /
`SeekFirst` FALSE / `Step 1` / `Expire 1 + Grace 0`, `TimeLimit` raised 2 → 3 so the
payer-side deadline 1 + 0 + 2·1 = 3 sits inside the clock). The three reachability probes
each VIOLATED under `-simulate` (seconds each): `ProbeNoFallbackReleaseL` — a release fires
at all (payee D releases `{C,D}` at `now = 0` via the seek arm, since `OwnGivesDoneL` is
vacuously true for the payee, which gives on no tally — the expected edge case, matching
strict mode's unconstrained treatment of the payee, not a spurious hit);
`ProbeNoPrematureReleaseL` — the deadline arm (C releases `{B,C}` at
`now = 2 = ReleaseTimeL({B,C})` with its own give `{C,D}` still pending, the path strict
mode forbids); `ProbeNoLateSeekReleaseL` — the seek arm before the deadline (the early-sign
shortcut is live). The off-mode pin `FallbackOffInertL` HELD over an 18.7 M-state
`-simulate` sweep (`scratch-LocalFallbackOff.cfg` over `LocalConverge.tla`). The full
`LocalFallback` holding set (the LocalConverge L0 set, minus `SeekOrderedL`, which the
deadline arm violates by design) was checked clean two ways: one bounded BFS to a recorded
cutoff (272 M generated / 50.5 M distinct, depth 19, no violation) and a
`-simulate num=50000 -depth 80` sweep (18,774,574 states checked / 200 k traces, no
violation). A complete search of this config is not agent-runnable (the seek arm opens
releases from `now = 0`, roughly 10× LocalConverge), so, as elsewhere in this study, the
LocalFallback verdict is bounded + sim, not exhaustive.

**The gate refactor is a no-op in non-fallback mode — PROVEN by complete search.** Hoisting
the old flat gate inside `SignRelease`'s `\E e` is byte-identical because the non-fallback
arm of `ReleaseWindowOK` does not depend on `e`. The two L0 configs small enough to search
completely confirm it exactly (complete-search state counts are deterministic, so equality
is a proof, not a snapshot): `LocalDirectOff.cfg` (the `SeekFirst = FALSE` arm) on the
modified model finishes at **6,099,717 generated / 893,658 distinct / depth 30** — the
identical numbers of the pre-change run; `scratch-LocalFallbackSeekIdentity.cfg` (the
`SeekFirst = TRUE` arm, over `LocalDirectOff.tla`) finishes at
**4,003,209 / 672,082 / depth 30** on the modified tree and on a pristine-HEAD extract
alike. The three big regression configs (`LocalConverge`, `scratch-LocalSeek`,
`LocalBreakSilent`) were additionally re-run on the modified model as a health check: each
green (no violation) to a ~5-minute cutoff (24.1 M gen / 4.71 M distinct depth 15;
21.2 M / 4.87 M depth 16; 21.7 M / 4.32 M depth 14 — including `SeekOrderedL` on the seek
leg), the BFS queue still growing at the cut.

**Why the big configs' recorded counts cannot be matched (discovery).** The 13.4897 ticket
first asked the byte-identity check to reproduce the "bounded" state counts in the run
index (e.g. LocalConverge "27.9 M gen / 5.46 M distinct, depth 16"). Those are **time-cut
progress snapshots of uncompleted BFS runs**, not completed searches (the run index itself
says only `LocalDirectOff` is a complete search; everything else is bounded + simulation),
so they are not reproducible — a fresh unmodified-HEAD `LocalConverge` run sails past them
with the queue still growing, and the modified model tracks it within noise. The
complete-search configs (`LocalDirectOff`, `scratch-LocalFallbackSeekIdentity`) are
therefore the only deterministic byte-identity comparators, and that is how the no-op is
proven above; future byte-identity checks should use them, not the big-config run-index
numbers.

**Study verdicts are pending (`-fallback-study`).** This ticket adds and validates the
*mechanism* only — that the seek-then-sign release is reachable, that its deadline and seek
arms both fire, and that it leaves the L0 holding set and every pre-existing config
untouched. Whether the fallback actually repairs L0's findings 3–6 (the skew strand, the
remote short that breaks C5, the unrepairable strandings) — and at what cost — is the
`-fallback-study` sibling's question and is NOT answered here. One behaviour the study
should weigh: under the fallback the payee releases its own receive-tally immediately (the
seek arm at `now = 0`, before `Expire`), because `OwnGivesDoneL` is vacuous for a party
that gives on no tally — settled as a mode choice in this ticket, but a choice.

**Mechanism added — THE DELIVERY BOUND (13.48971).** The fallback's safety hangs on a
*network* assumption: the outcome from the payee must propagate payer-ward faster than the
per-position deadlines fall due, and with unbounded delivery (the model's default) there
is, for **any** finite `Step`, a schedule where a payer-side deadline fires before the
outcome arrives — that dependence is itself the key finding, and it is what this knob lets
the `-fallback-study` sibling quantify. Two overridable definitions, `DelayBound` (default
FALSE) and `Delay` (default 0): with the knob on, exploration is restricted to the
schedules a real network can promise — a signature message between two **live** parties is
delivered within `Delay` ticks of being sent. **Encoding (the soundness requirement):**
each in-flight message carries its **own birth tick** — a new variable `msgs`, a set of
`[to, sigs, born]` records mirroring `net`'s live content — and `TickL` may not advance
`now` past `born + Delay` while a live-destined stamped message is pending. A single
global lag counter would be unsound: a message sent into an already-busy network would
inherit a high count and be forced to deliver early, a strict *subset* of the
per-message-timely schedules, and any green invariant over it would be overclaimed;
per-message stamps allow every timely schedule (each message may sit its full `Delay`
regardless of other traffic) and forbid every late one — the faithful superset. Scoping
and limits, stated in the module header: the stamp layer covers the signature network
`net` **only** (`rnet`/`cnet` are frozen empty in every config the knob is meant for —
L1/L2 off — so the outcome evidence racing the deadlines travels entirely in `net`);
byzantine broadcasts and `LocalDirectOff`'s `DPushOff` feed `net` unstamped (unbounded
under the knob — superset-safe, but a byzantine or L1/L2 delivery-bound study must extend
the stamp set first); `NetGC` is incompatible (GC would orphan a stamp and hold the clock
against a message nothing can deliver) and an `ASSUME` rejects the pair, so bound configs
run GC off. Messages to `down` destinations are exempt (the bound is between live parties;
the exemption reads *current* `down`). On `Deliver`/`Drop` of one of several duplicates
sharing `[to, sigs]`, the **oldest** stamp is removed (keeping the younger bound on the
survivor only widens the schedule set; the reverse would force it early — unsound). No
spurious deadlock: `StampBackedL` (checked) pins every stamp group to at least as many
in-flight `net` copies, so whenever the guard blocks `TickL`, `DeliverL` of the blocking
message is enabled.

**Validation (all 2026-12-09, same jar/machine).** New smoke config `LocalFallbackDelay`
(the `LocalFallback` constants with `DelayBound` TRUE / `Delay` 1 / `NetGC` FALSE): the
full `LocalFallback` holding set plus `StampBackedL` HELD — bounded BFS to a recorded
cutoff (93.3 M generated / 24.2 M distinct, depth 16, ~19 min, no violation; the bound
only removes schedules, so every state here is a `LocalFallback` state, but the `NetGC`
flip makes the counts incomparable to that config's) plus a `-simulate num=50000 -depth 80`
sweep (26,347,971 states checked / 200 k traces, no violation; mean trace length 38 — runs
quiesce well before the depth cap). The three reachability probes each VIOLATED in seconds: `DelayInertL` (the
stamp layer really moves), `ProbeNoBoundedDeliveryL` (a message really is delivered under
the bound), and `ProbeNoClockStallL` — whose 8-state trace is the mechanism in one
picture: D's promise to C pushed at `now = 0`, one tick to `now = 1 = born + Delay`, the
message still pending to the live C, exactly where the guard blocks `TickL` and only that
delivery can move the run on. **Byte-identity with the knob off, by complete search** (the
only deterministic comparators — see the discovery note above): `LocalDirectOff.cfg`
re-ran to **6,099,717 generated / 893,658 distinct / depth 30** and
`scratch-LocalFallbackSeekIdentity.cfg` to **4,003,209 / 672,082 / depth 30**, both the
exact recorded numbers — the frozen `msgs` layer adds zero states. The off-mode pin ran
positively over the same complete space: `scratch-LocalDelayOff.cfg` (`DelayInertL` as an
invariant over `LocalDirectOff.tla`) finished clean at the same 6,099,717 / 893,658 /
depth 30 (an invariant list never changes the state graph).

**Study verdicts are pending (`-fallback-study`).** This knob adds the *mechanism* only.
Whether a timely network lets the fallback keep everyone whole — the smallest `Step` (as a
function of `Delay`) under which no honest party ends short, and what breaks when no such
promise holds — is the `-fallback-study` sibling's question and is NOT answered here.

## 13.48962 local lift — L1 (carried release): containment repaired, the loss runs to the payee or parks on the dark

The second layer of the local-lift study (plan 13.4896; mechanism in `Local.tla` behind the
`CarriedRelease` switch — module-list entry above). **Rule 5+**: once a party has *seen* a
release on the tally where it is RECEIVER — its own receipt is gone — it may append a
release chit to the tally where it is GIVER, **unilaterally, no receiver signature**, and
pass the token on; so on down the route to the payee, which has no give-tally and absorbs
the loss. This is the candidate repair for exactly what L0 reported broken: finding 3's
permanent skew strand, finding 4's remote short (C5 broken), findings 5–6's unrepairable
strandings behind a dark receiver. The headline, run: **it works at the value layer** —
`CarriedContainmentL` (at rest, no *live* honest party except the payee ends short) holds
in every carried config, bounded + sim, **containment (C4/C5) restored** where L0's
two-party release broke it. What the repair costs, also run: the loss has to land
somewhere — on the **payee** (its payment forfeited, exactly −1 of intention:
`PayeeSinkEvenL`) or on a **dark party** (the dropout sink), and the matching **+1
windfall rests wherever the first release was seeded, pinned by no invariant** (finding 4
below).

**Mechanism notes** (header of `Local.tla`, decisions pinned there). Two new variables
over L0: `rheld` (tokens delivered per node) and `rnet` (in-flight token messages), both
frozen `{}` with the switch off. **Visibility is held, not god's-eye** (the ticket's
central constraint): a chit is held by its *signer* from the signing instant
(`SignedRelsL`, derived from `rel`'s `by` field); everyone else — the tally's co-endpoint
included — holds it only after delivery (`SeenRelsL(n) = SignedRelsL(n) ∪ rheld[n]`), and
every carry-licence read goes through `SeenRelsL`. Contrast `PayeeReferee.tla`'s
receipt/`rexpired` NOTE, which declined exactly this and read its booleans god's-eye
(sound there — one honest signer, delivery schedule irrelevant): here *who has seen the
release* IS the question, so the signature travels — `CarryRelease` queues the new chit's
token to the give-tally partner atomically (appending to the shared record initiates its
sync; the partner's *visibility* still waits for `DeliverReleaseL`), and
`PushReleaseL`/`DeliverReleaseL` re-gossip in `Push`/`Deliver`'s exact shape. God's-eye
reads of `rel` remain only in the value layer (`BalL` — analyst's accounting), the dedup
guards, and property *antecedents*.

All runs TLC 2026.12.08, 4 workers, `-fpmem 0.5`, local-disk `-metadir` under
`/var/tmp/tlc` (deleted after recording); "bounded" is a BFS chunk stopped on a 4-minute
timer with the frontier depth noted, "sim" a `-simulate -depth 80` sweep stopped on a
2-minute timer (`-depth 60` for the steered witness generator). **NO VIOLATION anywhere
except the deliberate witnesses, each recorded as expected.** The L1 holding set (every
committed carried cfg): INVARIANTS `TypeInvariantL`, `ConvergesL`,
`LedgerCommitConsistentCL`, `KindOnceL`, `NoReassertL`, `ReleaseByEndpointL`,
`TokenGenuineL`, `CarryOrderedChainL`, `CarriedContainmentL`, `PayeeSinkEvenL`,
`ReleaseFreesGiverL`, `RecovInertL`, `OneUnitFloorL`, `SettledNoHonestShortL`,
`VoidEndEvenL`, `Atomicity`, `EdgeAtomicity`, `VoidSafety`; PROPERTIES `RecoveryStable`,
`CommitStable`, `LedgerAppendOnlyL` (`LocalCarriedCircular` adds `RingCarriedEvenL`).
Note the deliberate swap against L0: the strict `ReleaseCommitExclusiveL` /
`LedgerCommitConsistentL` / `ReleaseByReceiverL` hold **only with the switch off** — the
reverse arm breaks them by design (finding 3).

| Config | Shape | Outcome | Run stats |
|---|---|---|---|
| `LocalCarriedPayee` | all-honest carried base `⟨A,B,C,D⟩` (= `LocalConverge` constants + carry, ordered licence) | **no violation** of the full L1 holding set | bounded (19.6 M gen / 4.20 M distinct, depth 14) + sim (1.58 M / 12.5 k traces) |
| `scratch-LocalCarryProbe` | `ProbeNoCarryL`, deliberately FALSE | **VIOLATED** — a unilateral giver-signed release really attaches: rule 5+ fires | sim, 2.1 k / 19, <1 s |
| `scratch-LocalCarryWaveProbe` | `ProbeNoCarryWaveL`, FALSE | **VIOLATED** — two tallies carried-released: the token moved a hop, the wave is real | sim, 6.9 k / 56, 1 s |
| `scratch-LocalPayeeSinkProbe` | `ProbeNoPayeeSinkL`, FALSE | **VIOLATED** — the loss runs **all the way to the payee**: its own receive `{C,D}` carried-released by its giver | sim, 366 / 7, <1 s |
| `scratch-LocalLateCommitProbe` | `ProbeNoLateCommitRevivesL`, FALSE | **VIOLATED** — a late commit lands on a carried-released tally: edge ratified, no `orig`, value stays 0 (finding 6 non-vacuous) | sim, 16.0 k / 123, 1 s |
| `scratch-LocalReverseCarryProbe` | `ProbeNoReverseCarryL`, FALSE | **VIOLATED** — the **reverse arm** fires: a carried release lands on an already-committed tally and zeroes it | sim, 125 k / 1.0 k, 2 s |
| `scratch-LocalCarriedUnordered` | `CarryOrdered = FALSE` sweep: holding set MINUS `CarryOrderedChainL` | **all HOLD** — unordered carrying reaches no per-tally-unsound state (finding 7) | bounded (20.3 M / 4.39 M, depth 14) + sim (1.68 M / 13.3 k) |
| `scratch-LocalCarriedUnorderedStart` | `CarryOrderedChainL` alone under `CarryOrdered = FALSE` | **VIOLATED** — **the payer-start escape**: a remote token licenses the payer to start a fresh unwind (finding 7) | sim, 508 / 8, <1 s |
| `LocalCarriedConverge` | one break `⟨A,B,C,D,E⟩`, `Crashed = {D}` (= `LocalBreakSilent` + carry) | **no violation** of the full L1 holding set | bounded (17.8 M / 3.79 M, depth 12) + sim (1.27 M / 10.7 k) |
| `scratch-LocalCarriedRepairedCC` | `ProbeNoRepairedCC`, FALSE | **VIOLATED** — **C repaired**: L0 finding 4's short party rests EVEN — receive `{B,C}` released, give `{C,D}` shed by its own carry, D dark | sim, 436 / 14, <1 s |
| `scratch-LocalCarriedDarkSinkCC` | `ProbeNoDarkSinkCC`, FALSE | **VIOLATED** — **the dark sink**: the loss moved ONTO the silent D (−1, its receive carried away, its give committed); 43-state trace, windfall rests at the payer A (finding 4) | sim, 333 k / 2.8 k, 6 s |
| `LocalCarriedTwoBreaks` | two breaks, `Crashed = {B, D}`, honest C isolated | **no violation** of the full L1 holding set | bounded (18.2 M / 3.99 M, depth 12) + sim (1.68 M / 33.3 k) |
| `scratch-LocalCarriedIsolatedCT` | `ProbeNoIsolatedRepairedCT`, FALSE | **VIOLATED** — the isolated C **repairs itself**: both partners dark, receive self-released (self-signed = self-seen), give self-carried, C even — the ending L0 could not reach | sim, 1.3 k / 41, <1 s |
| `scratch-LocalCarriedDarkShortCT` | `ProbeNoDarkShortCT`, FALSE | **VIOLATED** — loss on dark D again; 36-state trace: windfall rests at dark B this time (finding 4) | sim, 103 k / 2.0 k, 3 s |
| `LocalCarriedDropMid` | `⟨A,B,C,D⟩`, `Crashed = {B}` — the carrier drops mid-wave | **no violation** of the full L1 holding set | bounded (19.7 M / 4.32 M, depth 14) + sim (2.14 M / 36.5 k) |
| `scratch-LocalCarriedLossAtDropCDW` | `ProbeNoLossAtDropCD` via the **steered generator** `LocalCarriedDropMidWitness` | **VIOLATED** — the loss **ends at the dropout**: B freed its giver pre-crash, dropped before shedding its give, give ratified — B dark and short (25-state trace).  Unsteered: sim 150 s no hit (after B's release the walk usually carries `{B,C}`, killing the un-released conjunct); BFS saturates depth 14 at 5 min (51.0 M gen / 10.6 M distinct), witness at ~depth 17+ | steered sim, 58.1 k / 648, 1 s |
| `scratch-LocalCarriedHandoffCD` | `ProbeNoHandoffCD`, FALSE | **VIOLATED** — **the handoff survives the crash**: B carried `{B,C}` (token queued atomically) then dropped; C, holding the delivered token, carries `{C,D}` on (finding 2) | sim, 22.7 k / 394, 1 s |
| `LocalCarriedCircular` | ring `⟨A,B,C,D,E⟩`, originator A = payee = sole voter, **`Crashed = {}`** (deliberate deviation from L0's `{C}`: dropout geometry is DropMid's; this isolates the wrap-around) | **no violation** — full L1 holding set **+ `RingCarriedEvenL`** (the rest law: everyone exactly even at rest) | bounded (15.1 M / 3.36 M, depth 12) + sim (715 k / 3.2 k) |
| `scratch-LocalCarriedFullUnwindCR` | `ProbeNoFullUnwindCR`, FALSE | **VIOLATED** — the **full carried unwind**: all five ring tallies released, seeded by one two-party release and carried the rest of the way round | sim, 830 / 23, <1 s |
| `scratch-LocalCarriedWrapCarryCR` | `ProbeNoWrapCarryCR`, FALSE | **VIOLATED** — the **originator carries across the wrap**: its receive `{E,A}` released, its give `{A,B}` shed by its own hand — "finish, never start" does not special-case the originator | sim, 1.5 k / 10, <1 s |
| `scratch-LocalCarryPinned` | add-a-variable regression for the **token layer**: pure L0 constants over `LocalConverge.tla`, switch off | **all HOLD** — `CarryInertL` positively (`rnet`/`rheld` frozen), L0 ledger discipline, `LedgerAppendOnlyL`: every wrapped action pins the two new variables | bounded (33.2 M / 6.44 M, depth 16) |
| `LocalDirectOff` (re-run) | the L0 exhaustive leg, now carrying two frozen extra variables | **no violation — EXHAUSTIVE, EXACT match to the L0 run**: 6,099,717 generated / 893,658 distinct / full depth 30, `PayerStrandedOff` holds — the frozen token layer adds zero states | exhaustive, 42 s |

**1. The headline — containment repaired at the value layer (C4/C5, R30; run).** Every
shape L0 reported as a live honest party's permanent loss or lock now rests even, by that
party's *own unilateral act*: the one-break short (L0 finding 4's C — witnessed even,
`scratch-LocalCarriedRepairedCC`), the isolated two-breaks party (L0 finding 5 — it can
always release its own receive, and that self-signed chit is already *seen*, so the carry
on its give needs **no live partner at all**: `scratch-LocalCarriedIsolatedCT`), and the
freed-then-dark stranding (L0 finding 6 — the carried release is precisely the
"passes on" L0 lacked). `CarriedContainmentL` pins it as an invariant, conditioned on rest
(`AllDealtL ∧ CarryRestL` — a licensed carrier that has not yet carried is mid-wave,
Recovery's admitted transient #3, excluded exactly as `WaveDone` excludes it): **no live
honest non-payee below its committed intention, anywhere, in any carried config** —
bounded + sim, not exhaustive. R30's progress claim strengthens from L0's "frees its own
reserved credit" to "frees it even when every partner is dark or silent" (H1: the L0
stuck-give trap and the two-breaks lock both dissolve — no dead reserved capacity at rest
for live parties).

**2. The signature travels — and the handoff survives the carrier (R31; run).** The wave
is a chain of *held* facts: each carry is licensed by a chit the carrier signed itself or
a token delivered to it, never by a fact it cannot possess (the module-header contrast
with `PayeeReferee`'s god's-eye receipt). Because `CarryRelease` appends to the shared
two-party record *and* queues the token atomically, a carrier crashing immediately after
its carry does not break the chain: the next party still receives the token and carries on
(`scratch-LocalCarriedHandoffCD` — B carries, drops, C passes it on). The chit outlives
its carrier; `rel` stays append-only (`LedgerAppendOnlyL`, R31) and no token ever names an
unreleased tally (`TokenGenuineL`). The L0 modelling boundary ("receiver signs then
crashes before the giver sees it" unrepresentable) is now half-lifted: *carried* chits
have an explicit delivery schedule; the two-party `SignRelease` chit still appears to both
endpoints atomically — flagged for the adversarial sibling if signature withholding is to
be modelled.

**3. The two pinned guard decisions (module header; run).** (i) **Ordered licence, not
`WaveReached`** — the licence is "a seen release on the tally where *n* is receiver",
which has **no unconditional base case**: a chain must be seeded by a genuine two-party
release, and a polyline's payer (no receive-tally) can never start one ("finish, never
start" — the `PayeeReferee.FinishFrozenWave` lesson, whose `RIdx = 2` base case would have
licensed the payer; `CarryOrderedChainL` pins the chain grounding as an invariant).
(ii) **The reverse arm** — no `edge ≠ "commit"` guard: a carry may land on an
already-ratified tally and *reverse* it (rule 5+'s "void or reverse", witnessed
`scratch-LocalReverseCarryProbe` → `ProbeNoReverseCarryL`). Without it the C11 race
would re-strand whoever a commit outran and the loss would stop short of the payee.
Consequence, checked: `orig` and `release` may now share a tally, so the holding set
carries the weakened `LedgerCommitConsistentCL` (`orig` still only on a committed edge; a
committed edge with no release still carries its `orig`) and `ReleaseByEndpointL` (every
chit signed by one of the tally's own endpoints — receiver for rule 5, giver for rule 5+);
`ConvergesL` survives **unchanged** (R22 — the value law never cared which side signed,
and reconnection-replay convergence carries straight over from L0). No clock and no
`Classify` guard on the carry: a carry is only enabled once some release exists and
`SignRelease` is already clock-gated, so carries are inherently post-window; a holder of
the full commit set may still carry — that is the reverse arm, not an accident.

**4. Where the loss lands now — and where the windfall rests, unpinned (C13, H1; run).**
At rest the −1 sits on the **payee** (its payment forfeited, exactly: `PayeeSinkEvenL`,
reachability `scratch-LocalPayeeSinkProbe`) or on a **dark party** — the wave cannot cross
a break (a token queued to a down node waits forever, `Deliver`'s rule), so the loss parks
at whoever stopped passing it on: the silent D in one-break
(`scratch-LocalCarriedDarkSinkCC`), dark D behind isolated C in two-breaks
(`scratch-LocalCarriedDarkShortCT`), the dropout B itself in DropMid
(`scratch-LocalCarriedLossAtDropCDW` — B freed its giver then dropped before shedding its
own give: self-inflicted by its own pre-crash signature, C12's shape). The matching **+1
rests at the giver of the first-released (seed) tally, and no invariant pins that**: in
the dark-sink trace it is the *payer* A (its give raced — released, committed, value
dead — so A keeps its unit while the payee is still paid by D); in the two-breaks trace it
is the *dark B*. Read from witness traces, not proven as a law. Note what this means one
layer up: a party can profit from a lift completing against a released tally, and under L1
nothing claws that back — the originator's confirmation (L2) is the sibling that asks
whether the windfall can be prevented rather than just located. C13's L0 face persists
unchanged: the raced commit still arrives and ratifies, it just moves nothing.

**5. The ring — fully committed or fully unwound, nothing between (run + argument).** On
the no-crash ring the rest law `RingCarriedEvenL` holds as an invariant: **everyone
exactly even at rest, always**. The argument (module header): one released tally at rest
forces, receiver by receiver around the ring (`CarryRestL`'s closure — closure toward the payee
on a cycle is the whole ring), every tally released; so rest is full circulation or full
unwind, both value-even. Both endings witnessed: the full carried unwind
(`scratch-LocalCarriedFullUnwindCR`) and the originator itself carrying across the wrap
seam (`scratch-LocalCarriedWrapCarryCR` — the originator is just another finisher;
`CarryOrderedChainL` stays green because the wrap release grounds its chain). Bounded +
sim, plus the closure argument; `Crashed = {}` by design — a ring with a dropout is
DropMid's geometry wrapped, not re-run (deviation from L0's `LocalCircular` recorded in
the module header).

**6. A release stays final under L1 (R30/R31; run).** `ReleaseFreesGiverL` — the
`-writeup` claim "a release frees the giver for good" — holds in every carried config:
nothing in L1 revives a released tally's value; a late commit still ratifies the edge and
moves nothing (`scratch-LocalLateCommitProbe`). Definitionally immediate from the ranking
plus append-only, committed so the *absence* of any reviving mechanism is pinned where L2a
will add one (`reassert` sits unused in the kind set; `NoReassertL` still green). The
answer changes under L2a — that is the sibling's question, not this layer's.

**7. The unordered leg — per-tally sound, but the payer escapes (run; flagged for
`-adversarial`).** With the wave guard off (`CarryOrdered = FALSE`: *any* seen release
licenses *any* give) the holding set minus `CarryOrderedChainL` **still holds**
(`scratch-LocalCarriedUnordered`, bounded + sim): no unsound ledger state, no live honest
short at rest — the per-tally discipline and the value law are order-independent. What
breaks is exactly the chain law: `scratch-LocalCarriedUnorderedStart` violates
`CarryOrderedChainL` in a 508-state sim — **the payer, licensed by a remote token, starts
a fresh unwind of a tally whose giver was never freed by its receiver**. In honest hands
that is harmless here (the payer sheds a give it would otherwise pay — someone toward the payee
ends short or the payee does, and containment still holds at rest); in *byzantine* hands
"any token licenses my give" is a payer-escape primitive — mint or forward one token,
unwind your own payment while the lift completes elsewhere. The ordered licence is the
committed form; the unordered result is a report, and the escape shape is flagged for the
`-adversarial` sibling (R5's evidence question: a carried chit names its signer, so an
unordered carry is at least *attributable*).

**8. Regressions — L0 is byte-for-byte undisturbed (run).** The token layer adds two
variables to every L0 config's state vector; two pins certify nothing else moved:
`scratch-LocalCarryPinned` (pure L0 constants, switch off) holds `CarryInertL` positively
— `rnet`/`rheld` frozen at `{}` through every wrapped inherited action — alongside the L0
ledger discipline; and the `LocalDirectOff` **exhaustive** leg re-ran to the **exact**
L0 numbers (6,099,717 generated / 893,658 distinct / depth 30, `PayerStrandedOff` green),
so the frozen layer provably adds zero reachable states there. The L0 findings table
stands unmodified.

**Honest scope.** Every L1 verdict is **bounded BFS (depth 12–16) + sim**, except the
`LocalDirectOff` regression (exhaustive) and the sub-second probe witnesses; the ring rest
law adds the closure **argument**; the windfall location (finding 4) is **read from two
witness traces**, not an invariant; the steered `LocalCarriedDropMidWitness` run is a
genuine reachable state of the unsteered spec (restriction only removes behaviours —
soundness argument in the module header, the `LocalBreakSilentWitness` precedent). Resting
states deeper than the bounded frontiers are unchecked — in particular no exhaustive leg
exists for any *carried* config (the token layer's breadth puts even the 4-node base past
an agent-runnable exhaustive run; a human/CI batch could close that). Deliberately not
asked here: byzantine token forgery, withheld tokens, and the release-vs-equivocation
licence ranking (`-adversarial`); the confirmation and its race (`-confirm`); the
cross-design comparison (`-writeup`). The goods/capacity layer stays off-model (H1 enters
only as the freed-capacity reading in finding 1).

## 13.48963 local lift — L2 (confirmation; L2a vs L2b): the payer's sign-off, safe-to-ship, and the clash priced both ways

The third layer of the local-lift study (plan 13.4896; mechanism in `Local.tla` behind the
`ConfirmRace` switch — module-list entry above). **Rule 6**: the originator (payer) signs
a **confirmation** once its own give-tally is orig-good with no release attached
(`SignConfirm`'s guard; `ConfirmNeedsGoodChit` pins that it never attests anything less),
and the payee does not ship before the confirmation reaches it — goods are outside the
model, so "shipped" reads as `SeenConfL(Payee)` throughout. Like the L1 token, the
confirmation is a **held fact, never god's-eye**: the signer holds it from the signing
instant, everyone else only after a delivery (`SeenConfL(n) = signed-by-n ∨ cheld[n]`;
transport `PushConfL`/`DeliverConfL` in `Push`/`Deliver`'s shape; `ConfGenuineL` — no
counterfeit in flight; `ConfStableL` — signed once, never unsigned). L2 exists to answer
**when is it safe for the payee to ship**, and to price the one remaining clash — a
confirmation meeting a timeout release on the same tally — under **both** resolutions, as
a comparison, not a decision: **L2a**, confirmation wins (the released chit **re-asserts**
— `ReassertL`, the ledger's third kind, receiver-signed and licensed only by a *seen*
confirmation on a ratified, released tally: `ReassertNeedsConfirmL` /
`ReassertByReceiverL` / `ReassertOnCommitL`; the ranking becomes
confirmation-outranks-release-outranks-unconfirmed-commit —
`ReleasedDeadUnlessReassertL`, `Silence.RuleEffectS`'s shape licensed by the confirmation
instead of the bare commit), and **L2b**, release wins (no re-assertion exists; the
confirmation is value-inert information and a carried unwind runs to the payee even when
it already shipped). The L2a capacity price is measured with `SilenceOverlift.tla`'s H1
layer adapted (`lift2`, an abstract second lift reusing freed room; derived
`ReservedL = Exposure1L + Exposure2L` against the per-partner `BoundL`; both promise arms
honest-discipline-guarded, so mere over-promising can never be the culprit —
`OverliftShapeL`, `Lift2MonotoneL`).

All runs TLC 2026.12.08, 4 workers, `-fpmem 0.5`, local-disk `-metadir` under
`/var/tmp/tlc` (deleted after recording); "bounded" is a BFS chunk stopped on a 4-minute
timer with the frontier depth noted, "sim" a `-simulate -depth 80` sweep stopped on a
2-minute timer (`-depth 60` for the steered witness generators). **NO VIOLATION anywhere
except the deliberate witnesses, each recorded as expected.** The **L2a holding set**
(`LocalConfirmPaid` / `LocalConfirmPartial` / `LocalConfirmN5`): INVARIANTS
`TypeInvariantL2` (the `rel` bound grows to 3 — orig + release + reassert can share a
committed-then-reversed-then-reasserted tally; L0/L1 keep the tight `TypeInvariantL`),
`ConvergesL2`, `LedgerCommitConsistentCL`, `KindOnceL`, `ReleaseByEndpointL`,
`TokenGenuineL`, `CarryOrderedChainL`, `ConfirmNeedsGoodChit`, `ConfGenuineL`,
`ReassertNeedsConfirmL`, `ReassertByReceiverL`, `ReassertOnCommitL`,
`ReleasedDeadUnlessReassertL`, `ConfirmedChitStandsL`, `ConfirmedEvenA`,
`CarriedContainmentNoConfL`, `ProbeNoLift2L` (positive — capacity layer frozen where the
overlift question is not asked), `RecovInertL`, `OneUnitFloorL`, `SettledNoHonestShortL`,
`VoidEndEvenL`, `Atomicity`, `EdgeAtomicity`, `VoidSafety`; PROPERTIES `RecoveryStable`,
`CommitStable`, `LedgerAppendOnlyL`, `ConfStableL`, `CleanStaysCleanL`. Note the
deliberate swaps against L1: `NoReassertL`, `ReleaseFreesGiverL`, `ConvergesL`,
`CarriedContainmentL` / `PayeeSinkEvenL` and (on the ring) `RingCarriedEvenL` are **not**
checked under L2a — the re-assertion breaks each by design (mid-reassert states, or the
reassert arm itself); their successors are `ReleasedDeadUnlessReassertL`, `ConvergesL2`,
the `~conf` restrictions `CarriedContainmentNoConfL` / `RingCarriedNoConfEvenL`, and the
L2a headline `ConfirmedEvenA`. `LocalConfirmRaceA` swaps `ProbeNoLift2L` for
`OverliftShapeL` + `Lift2MonotoneL` (lift2 armed); `LocalConfirmRaceB` (L2b) instead
carries **L1's value layer pin for pin** — `NoReassertL`, `ReleaseFreesGiverL`, original
`ConvergesL`, unrestricted `CarriedContainmentL` / `PayeeSinkEvenL` — plus the
confirmation pins and `ProbeNoOverliftL` **positive with lift2 armed**;
`LocalConfirmCircular` drops `ConfirmedChitStandsL` (ring counterexample, finding 5) and
uses `RingCarriedNoConfEvenL`.

| Config | Shape | Outcome | Run stats |
|---|---|---|---|
| `LocalConfirmPaid` | all-honest L2a base `⟨A,B,C,D⟩` (= `LocalCarriedPayee` constants + confirmation, lift2 off) | **no violation** of the L2a holding set | bounded (22.1 M gen / 4.73 M distinct, depth 14) + sim (2.97 M / 23.2 k traces) |
| `scratch-LocalConfirmProbe` | `ProbeNoConfirmL`, deliberately FALSE | **VIOLATED** — a confirmation really signs and propagates beyond its signer: rule 6 fires | sim, 93.7 k / 735, 2 s |
| `scratch-LocalConfirmPaidProbe` | `ProbeNoConfirmPaidL`, FALSE | **VIOLATED** — the **clean confirmed ending**: everything committed, no release anywhere, payee holds the confirmation — the state the payee ships in | sim, 1.57 M / 12.2 k, 14 s |
| `scratch-LocalReassertProbe` | `ProbeNoReassertL` (= `NoReassertL`), FALSE | **VIOLATED** — a released chit really **re-asserts**: the third kind is produced, the confirmation outranks the release | sim, 689 k / 5.4 k, 8 s |
| `scratch-LocalConfirmHealedRest` | `ProbeNoConfirmHealedRestL`, FALSE | **VIOLATED** — the **healed rest** is reachable with a genuine reassert in it: `ConfirmedEvenA`'s antecedent met other than by the clean ending | sim, 1.58 M / 12.3 k, 14 s |
| `scratch-LocalPayeeHealA` | `ProbeNoPayeeHealA`, FALSE | **VIOLATED** — the shipped payee's own reversed chit comes back **by its own hand**: it holds the confirmation and its receive-tally carries a reassert | sim, 296 k / 2.3 k, 4 s |
| `scratch-LocalShipLossRaceA` | `ProbeNoShipLossL` under **L2a**, FALSE | **VIOLATED** — the **shared pre-heal race state** (payee shipped, receive released, not yet reasserted) is reachable under L2a too; there it heals, under L2b it is the loss | sim, 72.9 k / 570, 2 s |
| `scratch-LocalConfirmGrace1` | `Grace 1` boundary leg: `ProbeNoReassertL`, FALSE | **VIOLATED** — a release signed at the latest possible instant (window opens exactly at `TimeLimit`) is still outrun and re-asserted: Grace narrows the clash window, never closes it | sim, 283 k / 2.2 k, 4 s |
| `LocalConfirmRaceA` | L2a + **lift2 armed** (`AllowLift2L`), same constants | **no violation** — Paid set − `ProbeNoLift2L` + `OverliftShapeL` + `Lift2MonotoneL`: the only road past `BoundL` is a reassert stacked on a reused slot | bounded (20.8 M / 4.42 M, depth 13) + sim (2.76 M / 27.7 k) |
| `scratch-LocalOverliftProbe` | `ProbeNoOverliftL` over RaceA, FALSE | **VIOLATED** — **THE OVERLIFT**: 60-state trace — C's give `{C,D}` released (capacity freed), lift2 reuses the room, confirmation lands, D reasserts: `ReservedL({C,D}) = 2 = BoundL + 1` at honest C, the in-model worst (and the ceiling — finding 2) | sim, 2.95 M / 29.7 k, 37 s |
| `LocalConfirmRaceB` | **L2b** + the same armed lift2 — the contrast | **no violation** — L1's value layer pin for pin (`NoReassertL`, `ReleaseFreesGiverL`, `ConvergesL`, `CarriedContainmentL`, `PayeeSinkEvenL`) + confirmation pins + **`ProbeNoOverliftL` positive**: L2b never overlifts | bounded (20.9 M / 4.44 M, depth 13) + sim (2.61 M / 26.1 k) |
| `scratch-LocalShipLossProbe` | `ProbeNoShipLossL` over RaceB, FALSE | **VIOLATED** — **THE SHIP LOSS**: 41-state trace — payee D holds the confirmation (shipped), its receive `{C,D}` ratified then carry-reversed, and under L2b forever; windfall rests at B (finding 3) | sim, 4.34 M / 43.6 k, 41 s |
| `LocalConfirmPartial` | one break `⟨A,B,C,D,E⟩`, `Crashed = {D}`, L2a, lift2 off | **no violation** of the L2a holding set | bounded (19.9 M / 4.25 M, depth 12) + sim (2.32 M / 19.5 k) |
| `scratch-LocalConfirmNotProof` | `ConfirmIsNotGlobalProof`, FALSE | **VIOLATED** — **the headline coexistence**: the payer's confirmation stands while a released, un-reasserted chit sits elsewhere on the route (finding 4) | sim, 383 k / 3.2 k, 7 s |
| `scratch-LocalBlindConfirm` → `scratch-LocalBlindConfirmW` | `ProbeNoBlindConfirmL`, FALSE; unsteered no hit (130 s, ~80 k traces — commit gossip outruns the confirmation), steered via `LocalBlindConfirmWitness` (gossip frozen once `conf` signs; restriction-only, soundness in its header) | **VIOLATED** — a party holds the confirmation while **not holding the commit evidence it attests**: the two facts travel independently | steered sim, 3.8 k / 26, <1 s |
| `scratch-LocalConfLostDark` → `scratch-LocalConfLostDarkW` | `ProbeNoConfLostL` over `Crashed = {A}`, FALSE; unsteered no hit (130 s, ~78 k traces — the walk kills A long before `conf` signs), steered via `LocalConfLostWitness` (crash guarded on `conf`, push layer omitted) | **VIOLATED** — the payer signs then crashes before any push: the confirmation is held by nobody live, in flight to nobody, unlearnable forever — the payee never ships: **stuck, not short** (finding 6) | steered sim, 5.2 k / 37, <1 s |
| `LocalConfirmN5` | five nodes all honest, L2a, lift2 off | **no violation** of the L2a holding set (route-length-independent) | bounded (19.6 M / 4.17 M, depth 13) + sim (2.21 M / 10.3 k) |
| `scratch-LocalConfirmRemoteN5` | `ProbeNoRemoteClashN5`, FALSE | **VIOLATED** — **the remote clash**: the confirmation coexists with a released, un-reasserted MIDDLE tally `{C,D}`, adjacent to neither the payer's confirmed edge nor the payee's | sim, 1.44 M / 6.7 k, 15 s |
| `LocalConfirmCircular` | ring `⟨A,B,C,D,E⟩`, originator A = payer = payee, L2a, lift2 off | **no violation** — Paid set − `ConfirmedChitStandsL`, with `RingCarriedNoConfEvenL` | bounded (16.6 M / 3.67 M, depth 12) + sim (1.68 M / 7.5 k) |
| `scratch-LocalConfirmWrapRelease` | `ConfirmedChitStandsL` on the ring, FALSE there | **VIOLATED** — **the wrap carry**: the originator receives on the wrap `{E,A}`, so once it is released A itself carries onto its own **confirmed** give `{A,B}` (finding 5) | sim, 3.14 M / 14.0 k, 35 s |
| `scratch-LocalConfirmNone` | the `ConfirmRace <- "none"` byte-identity twin over `LocalConfirmPaid` | **all HOLD** — the L1 holding set (as `LocalCarriedPayee`) + `ConfInertL` + `NoReassertL` + `ReleaseFreesGiverL` + `CarriedContainmentL` + `PayeeSinkEvenL` + `ProbeNoLift2L`, positively | bounded (22.2 M / 4.74 M, depth 14) |
| `scratch-LocalConfirmPinned` | add-a-variable regression for the **L2 block**: pure L0 constants over `LocalConverge.tla`, all switches at defaults | **all HOLD** — `ConfInertL` positively (`conf`/`cheld`/`cnet`/`lift2` frozen through every wrapped action) + `CarryInertL` + the L0 ledger discipline | bounded (30.9 M / 6.02 M, depth 16) |
| `LocalDirectOff` (re-run) | the L0 exhaustive leg, now carrying six frozen extra variables | **no violation — EXHAUSTIVE, EXACT match to the L0/L1 runs**: 6,099,717 generated / 893,658 distinct / full depth 30 — after this very re-run first **caught `DPushOff` missing the `varsC` pin** (finding 9) | exhaustive, 46 s |

**1. Safe to ship — the question answered, differently per variant (R26/R27, C9, C4/C5;
run + argument).** The clean path works under both variants: the confirmation signs and
propagates (`scratch-LocalConfirmProbe`), and the all-committed-no-release ending with the
payee holding it is reachable (`scratch-LocalConfirmPaidProbe`) — that is the state the
payee ships in. The variants part on what the payee's shipping *rests on*. **Under L2a the
payee's own held confirmation suffices**: the payee is its tally's receiver and (rule 1)
its own sole outcome signer, so it can always self-produce the ratification and, holding
the confirmation, self-reassert a released receive (`scratch-LocalPayeeHealA` — healed by
its own hand; no live partner needed). Pinned at rest by **`ConfirmedEvenA`**, the L2a
headline: once every tally is dealt and every released tally re-ratified and re-asserted
(`ReassertRestA`), **everyone — payee included, no exemption — sits at exactly its
committed intention**; its non-vacuity is `scratch-LocalConfirmHealedRest`'s witness, and
the pre-heal race state is explicitly reachable and explicitly transient
(`scratch-LocalShipLossRaceA`). That strengthens L1's containment (C4/C5): the payee
stops being the designated loss sink wherever the confirmation can reach. **Under L2b no
fact the payee can hold suffices**: the ship-loss witness has the payee holding the
confirmation *and* the full commit proof and reversed anyway (finding 3). What does
suffice is god's-eye `AllCommittedCleanL` — permanent once true (**`CleanStaysCleanL`**: a
first release needs an unratified edge, a carry needs an existing release) — but that is
whole-route knowledge, exactly what a local-reality protocol denies any single party. So
L2b's honest answer to "when may I ship?" is **never on held evidence alone**; L2a's is
"on your own held confirmation" — at the price of finding 2.

**2. The L2a price — overlift, worst and ceiling `BoundL + 1` (H1, R30; run + argument).**
`scratch-LocalOverliftProbe`'s 60-state trace is the priced clash: C's give `{C,D}`
released (the release *frees the giver's reserved capacity* — R30, the whole point of rule
5), the abstract second lift reuses the freed room under honest discipline (both promise
arms are guarded by the then-visible exposure), the confirmation lands and D re-asserts —
the re-taken unit stacks on the reused slot and honest C sits at
`ReservedL = 2 = BoundL + 1`. `OverliftShapeL` (held in RaceA, bounded + sim) pins that
the re-assertion is the **only** road past `BoundL` — mere honest over-promising can
never do it. The ceiling is an argument, not just the witnessed worst: `Exposure1L ≤ 1`
and `Exposure2L ≤ 1` per tally by construction, so `ReservedL ≤ 2` — the overlift is
**at most one unit per tally**, the same one-unit shape as Silence's H1 finding. Whether
to cap re-assertable exposure per party, and what the cap costs, was priced in the
overlift sibling — see § *13.48953 silence — overlift* (the per-party cap and the cut-off
race); deliberately not re-run here.

**3. The L2b price — the ship loss, exactly the forfeited payment (C13; run).**
`scratch-LocalShipLossProbe`'s 41-state trace: payee D holds the confirmation — it
shipped — and its receive `{C,D}` is ratified (`orig` present, D's own commit) and then
carry-reversed by C; under L2b nothing ever revives it (`ReleaseFreesGiverL` green in
RaceB). The loss is priced exactly: `PayeeSinkEvenL` (unrestricted, green in RaceB) puts
the shipped-and-reversed payee at `BalL = 0`, i.e. short by precisely its `Intended = 1` —
the forfeited payment, nothing more (`OneUnitFloorL` caps everyone at −1 regardless).
The windfall geometry is L1 finding 4's unchanged: in the witness trace the +1 rests at B
(receiver of the still-good `{A,B}`, giver of the released `{B,C}`), unpinned by any
invariant. What L2b adds to L1 is not a new value outcome but a broken *promise*: the
payee relied on a signal the protocol itself told it to wait for.

**4. The confirmation is NOT a whole-route proof (R5, C11; run).** The payer confirms on
its own chit alone, and that is all the confirmation ever attests:
`scratch-LocalConfirmNotProof` violates `ConfirmIsNotGlobalProof` — the confirmation
stands while a released, un-reasserted chit sits elsewhere on the route — and the N5 leg
sharpens it (`scratch-LocalConfirmRemoteN5`): the coexisting release sits on the **middle**
tally, adjacent to neither the payer's confirmed edge nor the payee's, so the clash is not
an endpoint phenomenon — it lives anywhere a release can. The two facts even travel
independently: a party can hold the confirmation without holding the commit evidence it
attests (`scratch-LocalBlindConfirmW` — the steered witness; the confirmation is a claim
*about* evidence, not the evidence). So "the payee waits for the confirmation" is
**necessary but not sufficient** under both variants — and what else it must wait for is
exactly the variants' split: under **L2a, nothing more** (its own held confirmation
completes its position by its own hand — finding 1); under **L2b, whole-route knowledge**
(`AllCommittedCleanL`) **it cannot locally have**. R5's evidence reading: the
confirmation is one more *attributable signed fact* in the gossip layer, not a route-wide
settlement certificate.

**5. The polyline shield — and the ring seam where it fails (run).** On every polyline a
confirmed payer chit is unassailable: `ConfirmedChitStandsL` (green in Paid/RaceA/RaceB/
Partial/N5) — at sign time the edge is ratified with no release, a two-party release needs
an unratified edge, and a carried release onto `PayerEdgeL` would need the **payer itself**
to carry, which a polyline payer (no receive-tally) never can under the ordered licence.
On the **ring** the originator *does* receive — on the wrap `{E,A}` — and
`scratch-LocalConfirmWrapRelease` violates the same invariant by design: the wrap release
carry-licenses A onto its own confirmed give `{A,B}`. The confirmation's own ground can be
pulled out across the route's seam, so the ring keeps only the rest laws: the `~conf` ring
law `RingCarriedNoConfEvenL` plus `ConfirmedEvenA` (on a ring `Intended = 0` for everyone,
so the confirmed healed rest is everyone-even). Same lesson as L1 finding 5: the
originator is not special — here, not even to its own confirmation.

**6. The lost confirmation — stuck, not short (R31, C12; run, steered).**
`scratch-LocalConfLostDarkW`: the payer signs and crashes before any push — the
confirmation is held by nobody live, in flight to nobody, and `PushConfL` needs a live
holder, so no party can ever learn it. The value layer is untouched (no release is forced
by a lost confirmation; the lift simply rests unconfirmed), the payee never sees the
signal and never ships: a **liveness** cost, never a value cost — the exact mirror of
finding 3, where the signal arrives and still lies. Together they bound what the
confirmation can be: present, it is not proof (finding 4); absent, it is not loss. C12's
reading: the crash is the payer's own, and the stuck state is self-inflicted in the same
sense as L1's dropout sink.

**7. Order independence — the clash verdict is a function of the final held sets (R22;
run).** `ConvergesL2` (green in every L2a config): per-edge value is a function of
(edge status, release presence, reassert presence) alone — confirmation-then-release and
release-then-confirmation on the same tally land in the same place given the same final
chits, because the ledger is append-only (`LedgerAppendOnlyL`) and the confirmation
monotone (`ConfStableL`). The ticket's ordering pin: reconnection-replay convergence
(L0 finding 1, L1 finding 3) survives the third kind.

**8. L2b is L1 at the value layer — the confirmation as pure information (R22, R30;
run).** `LocalConfirmRaceB` holds L1's entire value-layer pin set **unchanged**
(`NoReassertL`, `ReleaseFreesGiverL`, original `ConvergesL`, unrestricted
`CarriedContainmentL` / `PayeeSinkEvenL`) *and* never overlifts even with lift2 armed
(`ProbeNoOverliftL` positive — freed capacity, once reused, is never re-taken, because
nothing re-takes it). So the L2a-vs-L2b choice is cleanly separable: L2b changes **no**
value semantics at all — it only adds a signal — while L2a changes exactly one thing (the
reassert arm) and pays exactly one price (finding 2). The comparison the plan asked for,
in one line: **L2a trades a bounded, per-tally, one-unit capacity excursion for making the
payee's held confirmation sufficient; L2b keeps capacity exact and makes no held fact
sufficient.** Reported, not decided.

**9. Regressions — and the trap caught a real omission (run).** Three pins certify the
earlier layers undisturbed: `scratch-LocalConfirmNone` (the `"none"` twin over the L2a
base constants) holds the full L1 set + `ConfInertL` positively;
`scratch-LocalConfirmPinned` (pure L0 constants) holds `ConfInertL` + `CarryInertL`
through every wrapped inherited action to depth 16; and the `LocalDirectOff` exhaustive
leg re-ran to the **exact** L0/L1 numbers (6,099,717 / 893,658 / depth 30,
`PayerStrandedOff` green) — the frozen L2 block provably adds zero reachable states
there. That last run earned its keep twice: the first attempt **failed immediately**
("successor state not completely specified") because `LocalDirectOff`'s own `DPushOff`
action — the one inherited action defined *outside* `Local.tla` — was missing the
`UNCHANGED varsC` conjunct; one-line fix, re-run exact. The add-a-variable discipline
(every action pins what it does not touch, and a regression re-runs the frozen layers) is
load-bearing, not ceremony.

**Honest scope.** Every L2 verdict is **bounded BFS (depth 12–14) + sim**, except the
`LocalDirectOff` regression (exhaustive) and the probe witnesses; no exhaustive leg exists
for any confirmation-armed config. `ConfirmedEvenA`'s antecedent (`ReassertRestA` — every
released tally re-ratified AND re-asserted) is deliberately strong: weaker antecedents
admit reachable mid-gossip states where the conclusion fails (the derivation is the module
header's SAFE TO SHIP paragraph), so the invariant speaks only where the healing wave
could finish — who is short at the *excluded* rests (a released receive whose receiver is
dark can never re-assert) is read from the Partial witness traces, the L1 dark-sink
geometry with the confirmation watching. The overlift ceiling is a witnessed worst plus a
two-line argument, not an exhaustive sweep; the two steered witnesses are genuine
reachable states of the unsteered specs (restriction-only `WNext`, soundness argued in
each module header — the `LocalCarriedDropMidWitness` precedent), and their *unsteered*
no-hit legs are recorded in the scratch cfg headers. Goods stay outside the model
("shipped" = `SeenConfL(Payee)`), so the ship loss is a reasoning about reliance, not
modelled inventory. Deliberately not asked here: byzantine confirmation forgery or
withholding, the confirmation-vs-equivocation ranking (`-adversarial`); a per-party cap
on re-assertable exposure (priced in § 13.48953, not re-run); the L2a-vs-L2b **decision**
(`-writeup` — this section is the comparison it will cite).

## 13.48964 local lift — adversarial: ten attacks, nobody beats walk-away, and what proof each cheat leaves

The attack study of the local-lift design (plan 13.4896, sub-ticket 4; mechanism in
`Local.tla`'s adversarial layer — module-list entry above). The question, per attack:
**who ends short, what does the cheat gain, who is hurt, and what proof remains?** The
yardstick for "gain" is the **structural walk-away ceiling** `UnitRangeA`, checked in
every config: on a one-unit lift every node has at most one receive-tally (+1 at best)
and one give-tally (−1 at worst), so `BalA(n) ∈ −1..1` in **every reachable state** — no
single cheat can net more than **+1, exactly one direct-partner default**, which is what
simply walking away from a committed give already yields. The coalition extension is a
two-line argument plus per-instance checked ceilings: a coalition's net is the sum over
its **external** edges (internal edges cancel), bounded by its incoming external edges =
the direct-partner defaults available to it — so no coalition beats walk-away in
magnitude either (`CoalitionCeilingA`, pinned and checked in each `LocalCollude*`
wrapper). Attack guards model only what the direct partner can verify on the shared
record; every licence a partner *cannot* check is dropped from the byzantine action, and
that unverifiability is itself the recurring C9 finding below.

All runs TLC 2026.12.08, 4 workers, `-fpmem 0.5`, local-disk `-metadir` under
`/var/tmp/tlc` (deleted after recording); "bounded" is a BFS chunk stopped on a 4-minute
timer with the frontier depth noted, "sim" a `-simulate -depth 80` sweep stopped on a
2-minute timer. **NO VIOLATION anywhere except the deliberate witnesses, each recorded as
expected — every witness fired unsteered** (no steered module was needed in this leg).
The holding sets are per-attack (each wrapper header + cfg states its own and names what
is deliberately OFF it); the recurring members are the L1/L2 ledger-discipline pins, the
`A`-form rest laws (`CarriedContainmentA` — containment over `BalA` with the honest
carve-out `CarryRestA`, so a live byzantine giver that refuses to carry cannot make the
conditioner vacuous exactly where it parks the harm), `UnitRangeA`, and
`SettledNoHonestShortL`. One modelling error was found and fixed during the runs:
`LocalByzRefuseRelease`'s committed `RemoteEdges` pin claimed `{{C,D}}`, but with the
cheat at B the neighbourhood `{A,B,C}` leaves only the payee D outside — no edge is
remote; the pin is now honestly `{}` (TLC rejected the false `ASSUME` on first run).

| Config | Shape | Outcome | Run stats |
|---|---|---|---|
| `LocalByzHideCommit` | `⟨A,B,C,D⟩`, byzantine payee D hides its C (`ByzQuietVote`), L1 | **no violation** — L1 holding set (A-forms) + `UnitRangeA` | bounded (17.5 M gen / 3.86 M distinct, depth 13) + sim (1.44 M / 9.3 k traces) |
| `scratch-LocalByzHiderForfeit` | `ProbeNoHiderForfeit`, deliberately FALSE | **VIOLATED** — the hider's forfeit ending: everything released, D's own receive late-ratified but value-dead, `BalA(D) = 0` (finding 2) | sim, 3.6 k / 26, <1 s |
| `LocalByzRelayHide` | `⟨A,B,C,D,E⟩`, byzantine interior relay C, **no switches** (withholding = scheduling), L1 | **no violation** — L1 holding set (A-forms) + `UnitRangeA` | bounded (15.2 M / 3.33 M, depth 12) + sim (1.13 M / 4.6 k) |
| `scratch-LocalByzRelayShort` | `ProbeNoRelayShort` (`BalA(B) ≥ 0`), FALSE | **VIOLATED** — honest B transiently short: released its receive pre-proof, give ratified when the commit came round the closing link; heals by carrying at rest (finding 3) | sim, 3.10 M / 12.7 k, 32 s |
| `LocalByzFalseSilent` | `⟨A,B,C,D,E⟩`, byzantine interior C: `ByzFalseCarry` + `ByzEarlyRelease`, L1 | **no violation** — L1 set **minus `CarryOrderedChainL`** (the attack's fingerprint, off by design) + `CarriedContainmentA` (HOLDS — the laundering exploits the payee sink, it does not break containment) | bounded (15.5 M / 3.50 M, depth 12) + sim (1.16 M / 4.8 k) |
| `scratch-LocalByzChitLands` | `ProbeNoByzChitA`, FALSE | **VIOLATED** — a byzantine-signed release chit lands on the record: form valid, licence absent | sim, 76 / 10, <1 s |
| `scratch-LocalByzFalseCarryFires` | `CarryOrderedChainL`, FALSE here | **VIOLATED** — the ungrounded giver-signed chit with no released tally on its payer side: the C2 fingerprint a chain audit names (finding 4) | sim, 98 / 6, <1 s |
| `scratch-LocalByzLaunder` | `ProbeNoLaunderA`, FALSE | **VIOLATED** — **the laundering**: the payee's receive carried-released by its honest giver while *no receiver-signed release exists anywhere* — nothing timed out (finding 4) | sim, 496 / 5, <1 s |
| `LocalByzRefuseRelease` | `⟨A,B,C,D⟩`, byzantine B = the payer's receiver, **no switches**, L1 | **no violation** — L1 holding set (A-forms) + `UnitRangeA` (the refuser's ceiling = the honest windfall geometry) | bounded (19.2 M / 4.19 M, depth 13) + sim (1.99 M / 13.5 k) |
| `scratch-LocalByzPayerStuck` | `ProbeNoStuckLiveRefuserA`, FALSE | **VIOLATED** — the payer stuck past grace on a pending give with a **live** partner: refusal = outage on the record (finding 3) | sim, 89 / 17, <1 s |
| `LocalByzNoConfirm` | `⟨A,B,C,D⟩`, byzantine **payer** A, `ConfirmRace = "L2a"` armed-and-inert, **no switches** | **no violation** — L1 set (A-forms) + **`ConfInertL` positive** (`SignConfirm` is honest-gated: L2a degenerates to L1) + `NoReassertL` positive | bounded (17.8 M / 4.02 M, depth 13) + sim (1.45 M / 8.9 k) |
| `scratch-LocalByzCleanUnshipped` | `ProbeNoCleanUnshippedA`, FALSE | **VIOLATED** — the clean all-committed ending with the confirmation never signed: the payee even and unshipped — **stuck, not short** (finding 6) | sim, 12.0 M / 73.0 k, 83 s |
| `LocalByzTerminusDouble` | `⟨A,B,C,D,E⟩`, byzantine payee E double-signs (`AllowVoteEquiv`), **recovery armed** (equiv-any), L1 | **no violation** — set minus `Atomicity`/`EdgeAtomicity` (commit-wins transient splits, § 13.487) and `RecovInertL` (recovery live); `RecoveredEvenA` + `CarriedContainmentA` green | bounded (9.99 M / 2.54 M, depth 12) + sim (650 k / 2.2 k) |
| `scratch-LocalByzBothFaces` | `ProbeNoBothFacesA`, FALSE | **VIOLATED** — some honest node holds E's C **and** NC: the C2 evidence, self-proving and attributable (finding 5) | sim, 265 / 10, <1 s |
| `scratch-LocalByzFullRecov` | `ProbeNoFullRecovA`, FALSE | **VIOLATED** — the full-recovery rest is reachable: proof produced, every tally recovered (`RecoveredEvenA` non-vacuous) | sim, 3.9 k / 16, <1 s |
| `LocalColludePayeeW` | `⟨A,B,C,D,E⟩`, **Byzantine = {D,E}**: payee + its witness, vote-equiv + `ByzQuietCommitOn`, recovery armed, L1 | **no violation** — `CoalitionCeilingA` (`BalA(D)+BalA(E) ≤ 1`), `CoalitionClawbackA` (≤ 0 at carried recovery-quiet rest once anything released), `CarriedContainmentA`, `RecoveredEvenA` | bounded (10.7 M / 2.79 M, depth 11) + sim (727 k / 2.1 k) |
| `scratch-LocalColludePeak` | `ProbeNoCoalitionPeak`, FALSE | **VIOLATED** — the +1 peak is reached (and on the clean ending it is just the payee's intended payment: the transient peak is not by itself a cheat) | sim, 59.8 k / 175, 2 s |
| `LocalColludeUV` | `⟨A,B,C,D,E,F⟩` (N6), **Byzantine = {C,D}**: two adjacent interior relays, `ByzFalseCarry` + `ByzEarlyRelease`, L1 | **no violation** — FalseSilent's set + `CoalitionCeilingA` (`BalA(C)+BalA(D) ≤ 1`): the second colluder buys **reach, not value** (finding 4) | bounded (13.0 M / 3.10 M, depth 11) + sim (918 k / 3.1 k) |
| `scratch-LocalColludeLaunderUV` | `ProbeNoLaunderA` over UV, FALSE | **VIOLATED** — the two-hop laundering: payee F's receive released by honest E, the chain bottoming through TWO byzantine hops in an ungrounded chit; nothing timed out | sim, 2.3 k / 11, <1 s |
| `LocalColludePayerPayee` | `⟨A,B,C,D⟩`, **Byzantine = {A,D}**: payer + payee, `ConfirmRace = "L2a"`, lift2 armed, `ByzQuietCommitOn` + `ByzBlindConfirmOn` + `ByzReassertOn` | **no violation** — L2a set minus `ConfirmNeedsGoodChit` (the blind confirmation IS the attack) and `ConfirmedChitStandsL`; **`OverliftShapeL` green**: the coalition can only TIME the known `BoundL + 1` overlift, not deepen it; `CoalitionCeilingA` (`BalA(A)+BalA(D) ≤ 1`), `ConfirmedEvenA` (non-vacuous — `scratch-LocalConfirmHealedPP`), `Atomicity` green (D single-faced) | bounded (16.7 M / 3.79 M, depth 12) + sim (1.38 M / 8.2 k) |
| `scratch-LocalByzTimedOverlift` | `ProbeNoByzTimedOverliftA`, FALSE | **VIOLATED** — **the byz-timed overlift**: exposure past `BoundL` where the reassert that did it is byzantine-signed — the coalition chooses when, and against whom (honest C) (finding 7) | sim, 6.9 k / 45, <1 s |
| `scratch-LocalConfirmHealedPP` | `ProbeNoConfirmHealedRestL`, FALSE | **VIOLATED** — `ConfirmedEvenA`'s antecedent is reached WITH a genuine reassert in it: the healed rest is reachable in this attack config, so the `ConfirmedEvenA` green above is **non-vacuous** (added in review) | sim, ~4 k / few, <1 s |
| `LocalByzCircular` | ring `⟨A,B,C,D,E⟩`, **byzantine originator A** = payer = payee = sole voter: vote-equiv + blind confirm + byz reassert, **recovery armed**, L2a | **no violation** — ring rest laws `RingCarriedEvenA` + `RecoveredEvenA` carry the self-harm verdict (finding 8); reassert form pins + `UnitRangeA` green; off: `Atomicity`/`EdgeAtomicity`, `ConfirmedChitStandsL` (ring), `ConfirmNeedsGoodChit`, `RecovInertL` | bounded (9.36 M / 2.39 M, depth 11) + sim (558 k / 2.1 k) |
| `LocalDirectOff` (regression re-run, from the layer's build) | the L0 exhaustive leg over the edited `Local.tla` (switches all FALSE) | **no violation — EXHAUSTIVE, EXACT match to the established L0/L1/L2 numbers**: the shared definitions are byte-stable under the adversarial additions | exhaustive, 6,099,717 gen / 893,658 distinct / full depth 30, 46 s |

**1. Nobody beats walk-away — the ceiling is structural, and coalitions don't stack
(R30, H1, C2; run + argument).** `UnitRangeA` holds in all ten attack configs: every
party, honest or byzantine, sits in `BalA ∈ −1..1` in every reachable state, so the best
any cheat extracts is +1 — **one direct-partner default**, available all along by just
walking away. Coalitions: internal edges cancel in the coalition sum, external edges
bound it (the two-line argument), and the three checked instances pin it —
`{D,E}` (payee+witness), `{C,D}` (two relays, N6), `{A,D}` (payer+payee): each
`CoalitionCeilingA ≤ 1`. The strongest coalition result is `LocalColludePayeeW`'s
**clawback**: at carried, recovery-quiet rest with anything released, the L1 wave has
necessarily run to the coalition's incoming edge and the coalition holds ≤ 0 — the +1 is
transient, and on the clean ending it is just the payment the payee was owed. **No
`ColludeShare` action was needed anywhere**: adjacent colluders are peers, and the
polyline closing link makes payer and payee peers — ordinary Push/PushConfL *is* the side
channel (contrast `RecoveryCollude`, where the colluders were not adjacent).

**2. Hide the commit — self-harm, and no proof (C9, C4/C5; run; L2a leg argued).** The
byzantine payee that signs C quietly only rearranges its own loss: while the commit is
hidden every honest receiver's window opens, the releases fire, the carried wave runs
payer → payee, and the hider's own receive is carried-released by its honest giver — a
late reveal ratifies edges but revives nothing (release outranks unconfirmed commit), so
the hider forfeits its own payment (`BalA(D) = 0`, witnessed). Honest parties are
contained (`CarriedContainmentA`). **Proof trail: none** — a withheld commit is
indistinguishable from a voter that never voted plus an outage; the late-revealed C is
attributable but proves only lateness, **which no record dates** (C9). The L2a leg is
argued, not run: a surfaced commit + confirmation heals *honest* parties via `ReassertL`;
the byzantine payee's own receive stays dead (honest reassert excludes byzantine
signers).

**3. Refusal IS outage — the C9 statement, three ways (C9, R26, C4/C5; run).** Three
attacks are pure withholding with **no switch at all** — the byzantine node simply lacks
its honesty-gated duties, and Push/Deliver being optional makes "never relays" just a
schedule TLC explores. (a) **Refuse-release** (`LocalByzRefuseRelease`, the worst seat:
the payer's receiver — the payer has no receive-tally, so no carried wave can ever free
it): the payer sits stuck past grace on a pending give with a **live** partner — at the
record layer a live refuser and a dark partner produce the same thing, nothing
(witnessed). The refuser gains nothing beyond the honest windfall geometry; the harm is
the payer's parked capacity, repaired by nothing but the refuser's own signature.
(b) **Relay-hide** (`LocalByzRelayHide`): a single relay cannot hide the commit — the
closing link routes the self-proving commit set around it (R26); honest B can be
*transiently* short (witnessed) but frees itself by carrying at rest; the dead tally
parks at the refuser's own edges. Total hiding would require cutting **every** path —
exactly the `LocalDirectOff` geometry, already studied exhaustively; its stranding
findings carry over, cited not re-run. (c) **Withheld confirmation** (finding 6). In all
three: **containment holds, the cheat gains nothing on the record, and no proof exists**
— because not signing produces no signature. The stuck party can document its asks only
outside the record.

**4. The false "he went silent" — laundering through the payee sink, and collusion buys
reach, not value (C2 with a C9 caveat, C4/C5, R31; run).** The one attack that moves
value without any timeout: byzantine C appends an **ungrounded** giver-signed release to
its own give-tally ("my receive was released" — nothing behind it), which licenses the
next *honest* carrier for real, and the wave runs to the payee — the payee pays though
nothing timed out (witnessed: no receiver-signed release exists anywhere in the trace).
Formally `CarriedContainmentA` **holds**: the loss lands on the payee, and the payee is
*exempt by design* — the finding is that the attack **exploits the payee-sink design**,
not that it breaks containment; wherever containment contains in this study, the
payee-sink exemption is doing the containing. The cheat's gain is the ceiling +1
(receive committed, give self-released), never more. **Proof**: the ungrounded chit is
attributable C2 evidence — `CarryOrderedChainL`'s violation names a giver-signed release
with no released tally on its payer side — **but only to a chain audit**: the direct partner sees
a well-formed chit it cannot locally refute (its licence reads only "a release exists on
my receive-tally") — the C9 caveat on an otherwise C2 proof. The two-colluder version
(`LocalColludeUV`, N6) deepens the audit, not the theft: the chain now bottoms through
two byzantine hops before the first honest carrier, the coalition still nets ≤ +1
(`CoalitionCeilingA`), and honest A, B, E are never short at rest. `ByzEarlyRelease`
alone is pure self-harm: the signer is the tally's receiver, forfeiting its own receipt.

**5. The double-sign — the one attack that leaves self-proving evidence, and recovery
answers it (C2, R22; run).** The byzantine payee that signs both C and NC
(`LocalByzTerminusDouble`, recovery armed) hands every honest node that assembles both
faces a **portable, attributable, self-proving** licence (`ProbeNoBothFacesA`
witnessed): the recovery layer (§ 13.488) reverses every tally behind the offender's
boundary — at the payee, that is *every* tally — and at the full-recovery rest every
honest party is exactly even (`RecoveredEvenA`): the forfeited payment lands on the
double-signer. Self-harm again, but **this** cheat is the only one that can be proven
from the record alone — the C2/C9 divide of this whole study: *signing two things proves
itself; signing nothing proves nothing.* This is also the first config pair to arm the
release ledger and the recovery layer together, which forced the ranking question:
`BalA` ranks a recovery chit above **everything** on its tally — above the orig, the
release, even an L2a reassert (a proven-equivocation unwind cannot be re-taken by a
confirmation). **Tested, reported, not decided** — the honest configs are untouched
(`BalA = BalL` wherever recovery is quiet).

**6. The withheld confirmation — the payer's only lever is hesitation (C9, C12, R31;
run).** The byzantine payer under L2a with no switches simply never signs
(`SignConfirm` is honest-gated), and the whole confirmation layer provably stays frozen
(`ConfInertL` checked **positively**: L2a with a byzantine payer degenerates to L1, no
reassert can ever be licensed). The clean all-committed ending is reachable with the
confirmation never signed — the payee ends **even and unshipped: stuck, not short**
(witnessed). On the record the withholder gains nothing (its give is committed:
`BalA(A) = −1`, the intention it signed); what it buys is the payee's hesitation —
priced outside the model as L2's finding 6 (signed-then-lost), cited not re-run. Proof:
none — an unsigned confirmation is indistinguishable from a slow one (C9). Note the
**schedule equivalence**: to the partner's held record, "byzantine withholds X" and
"honest X is merely late" are the same prefix — which is why every withholding verdict
here is also a statement about slow honest networks.

**7. The payer+payee coalition under L2a — collusion buys timing, not depth (H1, R30,
R5; run; L2b leg argued).** The sharp L2 attack (`LocalColludePayerPayee`): the payee
quiet-commits, releases fire, lift2 reuses the freed capacity, the payer **blind-confirms**
(no edge guard — `ConfirmNeedsGoodChit` is the deliberate violation of this config), the
confirmation reaches the payee through the ordinary transport (the closing-link pair are
peers — no side channel needed), and the payee's **byz-timed reassert** re-takes the
released unit on a reused slot. Verdict, run-backed: **`OverliftShapeL` holds** — the
only road past `BoundL` is still a reassert stacked on a reused slot, so the coalition
cannot overlift *more* than the honest L2a clash already priced (`BoundL + 1`, § 13.48963
finding 2); it can only choose **when**, and **against whom** (honest C — witnessed, the
byzantine-signed reassert past `BoundL`). The reassert's *form* cannot be counterfeited
(`ReassertNeedsConfirmL` / `ReassertByReceiverL` / `ReassertOnCommitL` all green under
attack). **The carriage asymmetry** (design note at `ReassertL`, priced here): honest
`ReassertL` does not carry the confirmation that licensed it; adversarial `ByzReassert`
deliberately does (`cheld'[Giver(e)] = TRUE` — validation is delivery). With carriage,
the honest giver handed the confirmation by the chit itself reasserts its **own** receive
and heals the chain onward — the selective-reveal *value* gain collapses to 0, leaving
timing as the coalition's only lever. An implementation where the reassert chit does
*not* carry its licence re-opens the selective-reveal window (the honest partner sits at
−1 until gossip catches up); carriage is therefore a **recommended design property**, not
an optimisation. The L2b leg is argued, not run: under L2b the confirmation is
value-inert — there is nothing to spring; suppressing it is just the walk-away unwind,
already priced. One honest caveat: `Exposure1L`'s void branch (NOTE at its definition)
warns that a void→re-commit flip could break `OverliftShapeL`'s *shape* without a
reassert; it stays unreachable here because the sole voter signs one face ever
(`ByzQuietVote` keeps `~HasVoteFace` as its guard), but a vote-equivocating voter with
lift2 armed must re-examine that branch — no committed config arms both.

**8. The circular originator — everything it does is self-dealing (R5, C11; run).** The
ring collapses terminus-double and payer+payee into one node: `LocalByzCircular` arms
*everything* at the originator (double-sign, blind confirm, byz reassert, recovery live)
and nothing breaks that the polyline versions didn't already price. On a ring
`Intended = 0` for everyone, and the ring rest laws carry the verdict: at carried
recovery-quiet rests every honest party is even (`RingCarriedEvenA`), at the
full-recovery rest likewise (`RecoveredEvenA`) — and since the per-edge contributions
sum to zero over the ring and every honest term is zero, **`BalA(A) = 0` at those rests
follows arithmetically**: the byzantine originator's give and receive cancel; whatever
it extracts on one side it owes on the other. Its double-sign hands every honest partner
the C2 licence to unwind everything (recovery outranking even its own reassert — the
tested ranking again). The ring's only genuine casualty is already known from the honest
study: `ConfirmedChitStandsL` fails on every ring by design (the wrap carry, § 13.48963
finding 5).

**9. Does a release free the giver for good? — the revive ladder (R22, R30; run,
consolidated).** The study's cross-cutting answer, now complete: under **L0/L1 nothing
revives a released tally** — not a late commit (`ReleaseFreesGiverL`, `NoReassertL`
positive in every L0/L1 attack config), not a byzantine chit (form-valid byzantine
releases only *kill* value, never move it to the cheat). Under **L2a exactly two things
revive**: a seen confirmation licenses an honest reassert, and (new here) a byz-*timed*
reassert — same form, same licence, chosen moment (finding 7). And **a recovery chit
kills even a reassert**: the tested ranking places proven-equivocation recovery above
the whole release ledger on its tally (finding 5). So the freed-capacity rule a giver
may rely on is conditional by layer: unconditional under L0/L1/L2b; under L2a,
conditional on no confirmation ever surfacing — which is exactly the overlift price
already accepted for L2a, neither widened nor deepened by any byzantine schedule tested.

**Honest scope.** Every attack verdict is **bounded BFS (depth 11–13, 4-minute timer) +
sim (2-minute timer)**; **no exhaustive leg exists for any attack config** (the honest
layers have one: `LocalDirectOff`), so these are breadth results, not proofs — the
structural claims (`UnitRangeA`, the coalition sums) carry the argument weight, the runs
the reachability and the rest-law weight. All ten configs reached their attack's
**resting shape** in the witnessed traces (forfeit rest, stuck-past-grace, laundered
rest, full-recovery rest, clean-unshipped rest, byz-timed overlift state); none of the
scratch witnesses needed steering. The **byte-identity caveat** on the regression:
`LocalDirectOff` checks `OffSpec`, whose `OffNext` does **not** contain the new byzantine
disjuncts — the byte-identity of `LNext` itself rests on the five switches defaulting
FALSE plus `Byzantine = {}` making the new disjuncts identically false in every honest
config; the exhaustive re-run (exact-match numbers in the table) guards the **shared
definitions** both specs use. `ByzEquivocate` (promise equivocation) is deliberately not
switch-gated — it is every byzantine participant's only way to promise at all, and under
commit-wins its NP face is near-inert; each attack cfg's header says so rather than
fighting it. Goods stay outside the model throughout ("shipped" = `SeenConfL(Payee)`),
and all signature facts are held-visibility, never god's-eye. Deliberately not asked
here: non-adjacent coalitions over the release layer (the adjacency cases turned out to
need no side channel; a remote coalition has *less* — it must gossip through honest
nodes), byzantine referees (no referee exists in payee-decides), a vote-equivocating
voter with lift2 armed (the `Exposure1L` void-branch caveat, finding 7), and the
L2a-vs-L2b **decision** (`-writeup`; this section is the attack half of the comparison
it will cite).

## 13.48972 local lift — the fallback studied: who ends short, stuck or whole under seek-then-sign

The study of the rule **as the developer wrote it** (mechanism landed by 13.4897 — a
receiver first *seeks* the same release toward the payee and may sign at once when its own
gives are dealt with, but past the per-position deadline
`ReleaseTimeL(e) = Expire + Grace + PositionL(e)·Step` it signs regardless — plus the
13.48971 delivery bound: a signature message between two live parties arrives within
`Delay` ticks of being *sent*). This section runs that model and answers six questions:
who ends short, stuck or whole when parties go silent or messages run late, and at what
cost; and it compares the answers with the two release behaviours already studied (sign
freely; strict `SeekFirst` ordering) and with L1's carried release.

**The two schedule regimes.** Every answer is tagged with the schedule set it is a claim
about:

- **Free schedules** — the raw model: `Vote` is never clock-gated, `Push`/`Finalize` are
  optional, and the delivery bound stamps a message only once it is *sent*, so the payee's
  decision time and every holder's forwarding time are unbounded even with the bound
  armed. Greens here are claims about every schedule.
- **Duty-compliant timely schedules** — a restriction-only wrapper (`TNext ⇒ LNext`, same
  init, so every wrapper behaviour is a genuine behaviour of the raw spec and any witness
  found is a real state; the technique is the steered witness generator inverted). Three
  duties, each a conjunct on the clock action: **(1) decide by Expire** — the clock does
  not pass `Expire` until the payee has voted; **(2) answer by your deadline** — the clock
  does not pass `ReleaseTimeL(e)` while receiver-of-`e`'s duty is open (tally pending and
  unreleased, no outcome in hand, own give not ratified) — discharged by signing the
  release; **(3) forward promptly** — before each tick, everything a live node holds is at
  each live peer or in flight to it. Plus the **seek-arm fix** (below). A fourth duty —
  **apply what you hold** (a held outcome must be finalized before the clock moves) — is
  examined *only* in the late-commit module (Q4); the threshold greens are deliberately
  **three-duty claims**. `bin/tlc` runs `-deadlock` (check disabled), so a wedged
  duty-blocked state would be silently dropped, not reported — the no-deadlock argument
  lives in `LocalFallbackTimely.tla`'s header, and every timely cfg family carries
  Rel/Clean/race non-vacuity probes as the tripwire against a silently-emptied space.

**Run hygiene.** All runs TLC 2026-12-09, same jar/machine, 4 workers, `-fpmem`,
`-metadir` under `/var/tmp/tlc` (deleted after recording). "bounded (time-cut)" is a BFS
stopped on a 6-minute timer with the queue still growing — a snapshot, **never a complete
search** (the run-index discovery in § 13.4897 applies: these counts are not
reproducible); "sim" is a `-simulate -depth 80` sweep (`-depth 40` where noted — the
timely witness spaces need wide-not-deep: bounded BFS explodes on them, 12 M distinct by
depth 17 with no witness in reach, while `num=150000 -depth 40` found the N4 race in
98 s; `-depth 60` for steered generators). Five witnesses defeated unsteered search and
needed steered generators (restriction-only, soundness header in each module — the
`LocalBreakSilentWitness` precedent); each unsteered miss is recorded in the table.

| Config | Shape | Outcome | Run stats |
|---|---|---|---|
| `scratch-LocalFallbackStrand` | `ProbeNoStrandL` over `LocalFallback` (free, Step 1) | **VIOLATED** — the deadline-arm strand survives the fallback | sim, 140 k states, 3 s |
| `scratch-LocalFallbackWideStrand` | same probe over `LocalFallbackWide` (free, Step 2, TL 5) | **VIOLATED** — wider spacing, same strand | sim, 970 k, 12 s |
| `scratch-LocalFallbackSeekShort` | `ProbeNoSeekCommitShortL` (free, conditions on `now < Expire`) | **VIOLATED** — **the committed-give seek short**: timing-free, at `now = 0` | sim, 2.20 M, 13 s |
| `scratch-LocalFallbackDelayStrand` | strand probe with the delivery bound armed (Delay 1) | **VIOLATED** — the bound alone stops neither mechanism | sim, 420 k, 6 s |
| `scratch-LocalFallbackDelaySeekShort` | seek short with the bound armed | **VIOLATED** | sim, 8.47 M, 50 s |
| `LocalFallbackTimely` | committed green: timely wrapper, N4, Step 2 = Delay + 1 — `LocalFallbackDelay` holding set + `StampBackedL` + **`ProbeNoStrandL` positive** | **no violation** — *on duty-compliant timely schedules* | bounded (time-cut: 23.7 M gen / 6.38 M distinct, depth 17) + sim (15.9 M / 125.6 k traces, time-cut) |
| `scratch-LocalFallbackTimelyRace` | `ProbeNoStrandL` at Step 1 = Delay (threshold − 1) | **VIOLATED** — the same-tick race (trace below); doubles as the green's sharpest non-vacuity | sim 150 k/40, hit after 93.3 k traces / 8.94 M states, 98 s |
| `scratch-LocalFallbackTimelyRel` / `...Clean` | `ProbeNoReleaseL` / `ProbeNoCleanEndL` under the green constants | both **VIOLATED** — the duty space is not silently empty | sim, <1 s / 2 s |
| `LocalFallbackSilent` | committed green: free schedules, N5, payee E, `Crashed = {D}`, L0 holding set minus `SeekOrderedL` | **no violation** | bounded (time-cut: 31.3 M / 6.67 M, depth 15) + sim (8.05 M / 100 k traces, completed) |
| `scratch-LocalFallbackSilentDirect` | `ProbeNoDirectShortFb` | **VIOLATED** — direct-partner short (C3/C4) | sim, 392 k, 5 s |
| `scratch-LocalFallbackRemoteShortW` | `ProbeNoRemoteShortFbW` via steered `LocalFallbackSilentWitness` (unsteered `scratch-LocalFallbackSilentRemote`: no hit in 16.1 M states at 50 k/80 **and** 40.3 M at 150 k/40) | **VIOLATED** — **C5 still broken on free schedules** | steered sim, 1.7 k states, 1 s |
| `scratch-LocalFallbackSilentStuck` | `ProbeNoStuckGiveFb` (sharpened: `Classify(held[C]) = "pending"` — genuinely no outcome in hand) | **VIOLATED** — the L0 stuck-give trap survives the fallback | sim, <1 s |
| `scratch-LocalFallbackSilentTwo` | two-dark green: `Crashed = {B, D}`, holding set | **no violation** | bounded (time-cut: 31.5 M / 6.71 M, depth 14) + sim (3.86 M / 100 k traces, completed) |
| `scratch-LocalFallbackSilentTwoStuck` | `ProbeNoTwoDarkStuckFb` | **VIOLATED** — enclosed C even but locked | sim, <1 s |
| `scratch-LocalFallbackTwoDarkShortW` | `ProbeNoTwoDarkShortFbW` via steered `LocalFallbackTwoDarkWitness` (unsteered `scratch-LocalFallbackSilentTwoShort`: no hit, 7.7 M + 23.1 M states) | **VIOLATED** — enclosed C short in a bad schedule | steered sim, 3.1 k, 1 s |
| `LocalFallbackSilentTimely` | committed green: timely wrapper + `CrashL`, N5, Step 2 / Delay 1 / TL 7 — holding set + `StampBackedL` + `ProbeNoStrandL` **and all three one-dark probes positive** | **no violation** — *on duty-compliant timely schedules* | bounded (time-cut: 19.3 M / 4.99 M, depth 15) + sim (11.6 M / 95.7 k traces, time-cut) |
| `scratch-LocalFallbackSTRaceW` | `ProbeNoStrandL` at Step 1 = Delay via steered `LocalFallbackSTRaceWitness` (unsteered `scratch-LocalFallbackSilentTimelyRace`: no hit in ~710 k traces across two 150 k/40 sweeps) | **VIOLATED** — the N5 intact race; the strand lands at **D, payee-adjacent** | steered sim, 1.7 k states, <1 s |
| `scratch-LocalFallbackSTDetourW` | `ProbeNoStrandL` at Step 3 = Delay + 1, Delay 2, via steered `LocalFallbackSTDetourWitness` (no unsteered attempt — deeper than the race, which already defeated 710 k traces) | **VIOLATED** — **the geometry finding**: naive Delay + 1 spacing fails past a dark relay; strand at C | steered sim, 165 k states, 5 s |
| `scratch-LocalFallbackSilentTimelyRel` / `...Clean` | Rel/Clean non-vacuity under the green constants | both **VIOLATED** | sim, <1 s / 3 min 34 s (8.96 M states — the clean ending is rare in the crash space) |
| `LocalFallbackLate` | committed green: late-payee wrapper (payee's duties dropped, everyone else dutiful, **four** duties), N4, Step 2 / Delay 1 / TL 5 — holding set + `StampBackedL` + `LateStrandContainedL` | **no violation** — *on schedules where everyone but the payee is duty-compliant* | bounded (time-cut: 25.4 M / 6.79 M, depth 16) + sim (12.7 M / 100 k traces, completed) |
| `scratch-LocalFallbackLateShortW` | `ProbeNoStrandL` via steered `LocalFallbackLateWitness` (unsteered `scratch-LocalFallbackLateShort`: no hit in 600 k traces / 57.5 M states at 150 k/40) | **VIOLATED** — the late payee strands **C, its payer-side direct partner**, under all four duties | steered sim, 10.6 M states / 90.6 k traces, 2 min 7 s |
| `scratch-LocalFallbackLateSlackW` | `LateStrandContainedW` via steered `LocalFallbackLateSlackWitness` (three duties — `ApplyDuty` off) | **VIOLATED at B** — without the apply duty the harm lands **one seat further** | steered sim, 52 k states, 2 s |
| `scratch-LocalFallbackLateRel` / `...Clean` | Rel/Clean non-vacuity under the green constants | both **VIOLATED** | sim, <1 s / 4 s |
| `scratch-LocalFallbackWideFreedBlind` | `ProbeNoPayerFreedBlindL` over `LocalFallbackWide` (free, Step 2) | **VIOLATED** — the payer's give freed while the route is still undecided | sim, 457 states, <1 s |
| `LocalFallbackByz` | committed green: free schedules, N5, `Byzantine = {C}` (pure withholding — no switches), Step 1 / TL 4 — core holding set + `UnitRangeA` + `OneUnitFloorL` | **no violation** — **no cheat beats walk-away** | bounded (time-cut: 29.7 M / 6.31 M, depth 14) + sim (17.0 M / 81.3 k traces, time-cut) |
| `scratch-LocalFallbackByzGain` | `ProbeNoByzGainFbL` | **VIOLATED** — the withholding receiver's gain: `BalA(C) = +1`, `BalA(B) = −1`, the victim its **direct partner** | sim (unsteered), 489 k states, 9 s |
| `scratch-LocalFallbackByzRefuser` | `ProbeNoStuckLiveRefuserFbL` | **VIOLATED** — the live refuser is observationally dead (C9) | sim, <1 s |
| `scratch-LocalFallbackByzEarly` | `ByzEarlyReleaseOn` green: holding set incl. `ReleaseByReceiverL` + `UnitRangeA` | **no violation** — early release is self-harm, bounded at walk-away | bounded (time-cut: 27.0 M / 5.67 M, depth 13) + sim (15.3 M / 73.0 k traces, time-cut) |
| `scratch-LocalFallbackByzEarlyChit` | `ProbeNoByzChitA` | **VIOLATED** — the early-release chit really lands on the shared record | sim, <1 s |

**Q1. All honest, no break — does anyone end short or stuck at rest?**

*Unbounded delivery: yes, at **every** finite `Step`, by two independent mechanisms.* The
threshold the rule hopes for does not exist over the raw model. (a) **The deadline-arm
strand** — witnessed at Step 1 (`scratch-LocalFallbackStrand`) and Step 2
(`scratch-LocalFallbackWideStrand`), and the generality is an argument, not a sweep:
`Vote` is not clock-gated and stamps cover only *sent* messages, so no deadline spacing
outruns a decision that has not happened. Plain words (the Step-1 trace): all four
promise and the sets circulate; the payee D votes commit at `now = 1` and pushes, but the
proof is never delivered to C; the clock walks to C's deadline; C, proof-less, signs the
release on its receive `{B,C}`; D then finalizes — `{C,D}` ratifies — and C ends at −1
with its receipt signed away, nobody dark, nobody malicious. (b) **The committed-give
seek short** (`scratch-LocalFallbackSeekShort`) — *timing-free*: the whole trace sits at
`now = 0`, before `Expire`, so no deadline is involved at all. The payee D votes and
finalizes immediately; `{C,D}` now shows `commit` on the *shared two-party record*; the
seek arm's `OwnGivesDoneL` reads that record and licenses C to release its receive
`{B,C}` **while the commit evidence is still in flight to C** (the guard that would block
it, `Classify(held[C]) ≠ "commit"`, reads C's *held* set). C ends −1 with nothing late
anywhere. **Finding against the rule as modelled**: "my give is ratified" must mean
*produce the commit and ratify your receive*, not *you may now sign your receipt away* —
the timely wrapper's seek-arm fix (`SignReleaseT`: no release while your own give is
ratified on the record) is exactly that repair, and with it the hazard is closed in every
timely module.

*Bounded delivery: the bound alone changes nothing* (`scratch-LocalFallbackDelayStrand`,
`scratch-LocalFallbackDelaySeekShort` — both mechanisms survive `Delay = 1`, because the
bound covers only messages already sent). *On duty-compliant timely schedules the
threshold exists*: **`Step >= Delay + 1` on the intact route** — green at Step 2 /
Delay 1 (`LocalFallbackTimely`: `ProbeNoStrandL` positive over the time-cut BFS and the
sim sweep), witness one below (`scratch-LocalFallbackTimelyRace`, Step 1 = Delay,
unsteered). The race trace is sharper than the arithmetic: all promises sync and the
clock ticks to 1; D votes commit at Expire **without finalizing** and pushes (proof born
1); the tick to 2 puts the delivery and C's deadline on the same tick; C
deadline-releases `{B,C}` *before* the delivery — and C's release makes
`OwnGivesDoneL(B)` true, so **B seek-releases `{A,B}` instantly, payer-ward, before any
clock movement**; D finalizes, `{C,D}` ratifies: C = −1, B = 0, A freed, D = +1. Even in
the race the harm lands only on the one racing seat; the cascade frees everyone
payer-side. In discrete-clock terms the threshold is strict: at `Step = Delay` the sign
can win the shared tick. **And the threshold is geometry-dependent** — deadlines count
*tally positions* but the proof walks the *message ring*: with a dark relay the proof
detours over the closing link (3 message hops against C's 2-position deadline), so the
corrected bound is `Step >= (3·Delay + 1)/2` — at Delay 1 that coincides with Step 2, at
Delay 2 the naive Delay + 1 (= Step 3) has a witness (`scratch-LocalFallbackSTDetourW`,
under Q2's module). These are **three-duty claims** (vote-by-Expire, answer-by-deadline,
forward-promptly, + the seek-arm fix); the fourth duty is Q4's subject.

**Q2. One dark party.** On *free* schedules the fallback repairs nothing L0 broke: the
direct-partner short (`scratch-LocalFallbackSilentDirect`), the **remote short — C5
still broken** (`scratch-LocalFallbackRemoteShortW`, steered: D relays nothing, the
deadlines force B's release of `{A,B}`, E's late vote then ratifies `{B,C}` — B = −1 two
seats from the silence), and the **stuck-give trap**
(`scratch-LocalFallbackSilentStuck`: C answered its giver while its own give `{C,D}`
sits pending behind the dark D — the probe is sharpened with "no outcome in hand", since
a C already holding the void outcome can settle its give by its own hand and is not
stuck). Who stays stuck forever: **only the giver to the dark party, and only while the
outcome is withheld**. On *duty-compliant timely* schedules at the detour-corrected
threshold (`LocalFallbackSilentTimely`, Step 2 / Delay 1), **containment is restored and
the trap closes**: all three one-dark probes hold *as positive invariants* — even the
dark party's direct partner ends whole (either endpoint can settle the shared tally, and
the forced outcome arrives before any deadline), and nobody is stuck past the outcome's
arrival. One Step below, the race returns (`scratch-LocalFallbackSTRaceW`: the strand
lands at D, the payee-adjacent seat, `{C,D}` released on the delivery's own tick,
`{D,E}` then ratified).

**Q3. Two dark parties.** Honest C between two silences (`Crashed = {B, D}`): the
committed holding set holds (`scratch-LocalFallbackSilentTwo`), and the typical ending is
**even but locked** (`scratch-LocalFallbackSilentTwoStuck`): C's receive self-released at
its deadline, its give pending forever — informationally islanded, both its peers down,
exactly L0's isolated-stuck shape with the deadline now forcing the receive side. The
**short** ending is reachable in bad schedules (`scratch-LocalFallbackTwoDarkShortW`,
steered: C's release forced before D's crash-straddling ratification of `{C,D}`). *Never
short under timely schedules* — **argued, not run** (no timely two-dark config was
built): the Q2 mechanics cover it — the forced outcome wave reaches C before C's
deadline by the same detour arithmetic, and C's give settles by C's own finalize; the
only two-dark novelty is that *both* of C's tallies lose their second signer, which
affects the stuck shape (the lock), not the short.

**Q4. Late commit — where does the harm land?** The late-payee wrapper
(`LocalFallbackLate`: the payee's two duties dropped — it may withhold its vote past
Expire and owes nothing on its own receive; everyone else keeps every duty; Step 2 =
Delay + 1, so whatever appears is the late commit's doing, not spacing). **Adjacency is
a theorem under the duties, and the trace ties it**: with all four duties (including
*apply what you hold*) the green `LateStrandContainedL` holds — the strand shape is
unreachable everywhere except C — and the witness
(`scratch-LocalFallbackLateShortW`) shows the harm landing exactly there: D withholds to
C's deadline 3; duty 2 forces C's release of `{B,C}` (B's seek-arm release of `{A,B}`
cascades instantly); D then votes **and finalizes** — `{C,D}` ratifies, never released
(D's seat is exempt and C is its *giver*, powerless to release it) — C = −1 with its
receipt signed away. C is the payee's payer-side **direct partner**: the duty-forced
release wave runs ahead of the late commit, so the only unreleasable tally is the
withholder's own receive, and the orig lands there. **The fourth duty is load-bearing**:
with `ApplyDuty` off (three duties), `scratch-LocalFallbackLateSlackW` lands the same
strand **at B, one seat further** — D votes + finalizes *at* tick 3, the `{C,D}` orig
closes C's duty without any release, the proof reaches C at 4 and C lawfully sits on it
unapplied; at B's deadline 5 B is still proof-less and duty-releases `{A,B}`; the proof
then lands and `{B,C}` ratifies: B = −1. (The C-short also remains reachable under three
duties, so the slack cfg checks the containment invariant, which excludes C, to isolate
the B-strand.) The threshold greens (Q1/Q2) deliberately stay three-duty — their race
witnesses rely on vote-without-finalize, and under all four duties the intact threshold
would shift (roughly to `Step >= Delay`); the apply duty is examined only here, as a
strengthening.

**Q5. The cost of the wait.** Arithmetic plus two witnesses. On timely schedules the
duty makes the per-position deadline an *upper bound*: the giver of tally `e` waits at
most `ReleaseTimeL(e) = Expire + Grace + PositionL(e)·Step` ticks for its capacity back
— payer-side tallies wait longest (position rises toward the payer), and the seek arm
can only shorten it (a payee-ward success releases at once, as the Q1 race's instant
B-cascade shows). The deadline arm really fires exactly at the deadline with the give
still pending (the 13.4897 gate witness `scratch-LocalFallbackPrematureProbe`, cited as
recorded). And the wait buys a real exposure: **the payer can be freed while the route
is still undecided** (`scratch-LocalFallbackWideFreedBlind`, 457 states: `{A,B}`
released with the lift's outcome nowhere on the record) — capacity back, knowledge not,
L0 finding 8's split reproduced by the deadline arm with nobody dark. Versus the strict
ordering: under `SeekFirst` the giver behind a dark receiver waits **forever** (L0
finding 9 — the lock spreads route-wide); the fallback trades that unbounded lock for a
bounded wait plus the release-while-blind window.

**Q6. Abuse.** Three legs, all over free schedules (`LocalFallbackByz`,
`Byzantine = {C}`). (a) **The withholding receiver nets exactly walk-away, off its
direct partner**: `scratch-LocalFallbackByzGain` (unsteered, 9 s) — byz C withholds its
release on `{B,C}` while the honest deadlines free everyone else; E's outcome ratifies
`{B,C}`: `BalA(C) = +1`, `BalA(B) = −1`, B the victim and C's direct partner. The
committed green bounds it there: `UnitRangeA` (every party in −1..+1) holds over the
time-cut BFS and the sim sweep — **no cheat beats walk-away**, so no fix ticket is
spawned. (b) **Claiming to seek is byte-identical to silence**: "I am seeking" is cheap
talk with no model action, so the refuser leg is (a) again — and the evidence finding is
C9's: a live refuser and a dead node produce the same observable
(`scratch-LocalFallbackByzRefuser`: A stuck behind a live C that simply never signs).
What the rule *does* leave: every honest release is a by-attributed chit on the shared
record (proof of cooperation); the refuser's silence leaves nothing to blame it with.
(c) **Early release is self-harm**: `ByzEarlyRelease` signs away the cheat's own receipt
(`scratch-LocalFallbackByzEarly` green: holding set + `UnitRangeA`, with the chit's
reachability pinned by `scratch-LocalFallbackByzEarlyChit`).

**The comparison** — the four release behaviours, one row per question (free-release and
strict-ordering cells cite § 13.48961; L1 cells cite § 13.48962; seek-then-sign cells
are this section):

| Question | Free release (L0) | Strict ordering (`SeekFirst`) | Seek-then-sign (this study) | L1 carried |
|---|---|---|---|---|
| All honest, skew only | short, permanent (finding 3, `scratch-LocalStrandProbe`) | no short found (bounded holding set, `scratch-LocalSeek`; **never probe-checked** — cited as recorded) | free schedules: short at every `Step`, two mechanisms; timely + bound + `Step >= Delay + 1` (geometry-corrected): whole | no live honest party short at rest except the payee (its own mode choice) |
| One dark: remote party (C5) | broken (finding 4) | not reached (bounded, as recorded) | free: still broken (`RemoteShortW`); timely at threshold: restored (`LocalFallbackSilentTimely` green) | holds at rest (payee exempt as sink) |
| One dark: stuck give | trap held open (finding 4) | unreachable — but the lock spreads route-wide (finding 9) | free: trap survives (`SilentStuck`); timely: stuck only until the outcome arrives | carried release frees payer-side; loss parks on payee or dark |
| Two dark: the enclosed party | short or locked (finding 5) | not studied | even-but-locked typical; short in bad schedules (steered); timely: argued whole | loss to payee or dark; enclosed shapes not re-run |
| Late commit containment | strand lands anywhere (finding 3's shape) | not studied | contained to the payee's direct partner under four duties; one seat further under three (`LateShortW` / `LateSlackW`) | loss runs to the payee (its payment) |
| Cost of the wait | release at `Expire + Grace`, immediate — and the race is the price (finding 2) | unbounded: stuck forever behind a dark receiver (finding 9) | bounded: `Expire + Grace + Position·Step` worst case; freed-while-blind window (`WideFreedBlind`) | wave frees payer-side once any release is seen |
| Abuse ceiling | ≤ +1 walk-away (attack configs are L1/L2a — stretched onto L0, see Caveats) | not studied | ≤ +1, witnessed at exactly +1 off the direct partner (`ByzGain` + `UnitRangeA` green) | ≤ +1 (§ 13.48964) |

**Scope and honesty notes.** Every timely green is a claim **about duty-compliant timely
schedules only** and is **bounded (time-cut) + simulation, never complete** — the
restriction is the finding (the rule's safety *needs* the duties; free schedules break
any spacing). The 5-ring was not re-run: the ring finding (L0 finding 7 — the harm is
route-shape-independent) covers the shapes by argument, and the detour geometry already
shows the route/ring split where it matters; recorded as a deferral, not a result. The
strict-ordering column's "short unreachable" is L0's bounded holding-set verdict, never
probe-checked there — cited as recorded, not re-claimed. The two-dark timely answer is
argued from Q2's mechanics, not run. Payee shortfall stays out of scope throughout: in
L0 it is always self-signed (the payee's receive releases via the vacuous seek arm at
`now = 0` — § 13.4897's recorded mode choice), reported as the mode choice, not counted
against containment.

## 13.4896 local lift — the side-by-side

The capstone of the local-lift study (plan 13.4896): the **local-reality** settlement design — a
lift reduced to what each party can decide and check for itself, with no referee and no voter
count — set beside every other settlement rule the model has run. The four studies behind it
(§§ 13.48961–13.48964) built the design in layers and attacked the finished thing; this section is
their index and the cross-rule contrasts, **no new runs**. Every cell cites a recorded verdict in
those subsections (by config name) and carries a tag; where a layer or a shape was not modelled,
the cell says so rather than inventing a run.

**The design, in one build.** Five pieces, each a layer of the study:

- **Payee-only decider** (rule 1): the payee is the lift's *only* voter — it alone signs the
  outcome (it may also void early), and there is no clock-driven vote, so no vote ties and no
  majority exist. The whole decision collapses to one party.
- **Directional settlement** (rules 2–3): a commit propagates payee→payer along the route, a void
  payer→payee — each party learns the outcome from the neighbour toward the decider.
- **Two-party release — L0** (rule 5): once a still-pending tally is past its deadline plus a grace
  window, its *giver* may ask its *receiver* to sign a **release** chit; the tally then moves no
  value, and a commit arriving **later does not revive it** — *release outranks commit* (the exact
  inverse of the silence rule's commit-outranks-timeout). Only the receiver signs, so a **silent
  receiver means no release, ever**.
- **Carried release — L1** (rule 5+): once a party has *seen* a release on the tally where it is
  receiver (its own receipt is gone), it may append a release to the tally where it is *giver*
  **unilaterally, no receiver signature**, and pass a token on — so the release runs hop by hop to
  the payee, which has no give-tally and absorbs the loss.
- **Confirmation — L2** (rule 6): the payer signs a **confirmation** once its own give-tally is
  committed with no release attached, and the payee does not ship before the confirmation reaches
  it. Goods are outside the model, so "shipped" reads throughout as *the payee holds the
  confirmation*. The one remaining clash — a confirmation meeting a timeout release on the same
  tally — is priced under **both** resolutions, as a comparison, not a decision: **L2a**
  (confirmation wins — the released chit *re-asserts*; the ranking becomes
  confirmation › release › unconfirmed commit) and **L2b** (release wins — the confirmation is
  value-inert information and the unwind runs to the payee even after it shipped).

**Tag convention** (same bar as § 13.4895). **witnessed** — a deliberately-false probe fired its
violation trace, or a steered generator reached a genuine reachable state (a reachability fact, not
a proof). **bounded + sim** — the standard two-leg treatment: a breadth-first chunk stopped on a
4-minute timer (frontier depth noted) plus a `-simulate` sweep stopped on a 2-minute timer; a
breadth result over the explored prefix, never exhaustive. **argued** — a mechanism or arithmetic
argument grounded in the runs (e.g. the walk-away ceiling's edge-sum, the overlift ceiling).
**reasoning** — a conclusion one layer *outside* the model: the goods / reserved-capacity (H1)
layer, or a party's reliance on an off-ledger signal. **exhaustive** attaches to a verdict TLC ran
to its complete state space — in this entire study that is **only** `LocalDirectOff` (893,658
distinct states, full depth 30), re-run byte-identical across L0/L1/L2/adversarial. Both route
shapes ran — **payment** (polyline `⟨A,B,C,D⟩`, whose closing link is a payee→payer message path,
not a tally) and **circular** (ring `⟨A,B,C,D,E⟩`) — and the all-honest and attack studies reached
**N = 5/N = 6**; where a variant ran on only one shape the cell says so.

**The standing line, read first.** The local-lift design buys **finality with no trusted third
party** — the payee alone decides, a timeout lets any giver free its own capacity, and (L2a) the
payee's own held confirmation tells it when it is safe to ship — and pays for it with a forfeit
that lands on the **payee or a dark party** rather than a referee (L1), a **bounded one-unit
overlift** (L2a only), and a lift that a **silent payee still strands**; no coalition anywhere beats
walking away, and equivocation is the one cheat the record can prove by itself. The model tests and
reports; adopting any rule is the doc owners' call.

### The four variants, across the six axes

Every cell traces to §§ 13.48961 (L0) / 13.48962 (L1) / 13.48963 (L2a, L2b) / 13.48964
(adversarial). "Short" is at the resting shape unless marked transient; goods/capacity cells are
**reasoning** because the goods layer is off-model.

| Axis | L0 (two-party release) | L1 (carried release) | L2a (confirmation wins) | L2b (release wins) |
|---|---|---|---|---|
| **Who can be left short, and for how long** | **An honest intermediary, forever, with no break and no cheat**: skew alone releases its *receive* while its *give* ratifies (`scratch-LocalStrandProbe`, witnessed), and release outranks commit so no late proof revives it. The harm reaches a **remote** party two seats from a silence — **containment (C5) broken at the value layer** (`scratch-LocalRemoteShortBSW`, steered witnessed) — and is route-shape-independent (`scratch-LocalCircularStrand`, witnessed on the ring). | **No live honest non-payee, anywhere, at rest** — containment repaired (`CarriedContainmentL`, bounded + sim). The −1 instead lands on the **payee** (payment forfeited, exactly: `PayeeSinkEvenL` / `scratch-LocalPayeeSinkProbe`, witnessed) or parks on a **dark/dropped party** the wave cannot cross to (`scratch-LocalCarriedDarkSinkCC` / `scratch-LocalCarriedLossAtDropCDW`, witnessed). | As L1, **plus the payee rescued wherever the confirmation reaches**: holding its own confirmation it self-reasserts its released receive (`ConfirmedEvenA`; `scratch-LocalPayeeHealA`, witnessed) — at the healed rest **everyone, payee included, sits at committed intention**. Residual short only **behind a dark party** (a released receive whose receiver is dark can never re-assert — read from the Partial traces). Pre-heal shortfall is transient (`scratch-LocalShipLossRaceA`, witnessed). | **The payee, forever, even after it shipped**: it holds the confirmation *and* the full commit proof, its receive is ratified then carry-reversed, and nothing revives it (`scratch-LocalShipLossProbe`, witnessed; `PayeeSinkEvenL` green in RaceB) — short by exactly its forfeited payment. Live honest intermediaries even (containment holds). |
| **How many colluders, and what they gain** (vs walk-away) | **Nobody beats walk-away**: `UnitRangeA` pins every party in `BalA ∈ −1..1` in every reachable state (bounded + sim), so the best any cheat nets is **+1 = one direct-partner default**, exactly what walking away yields. The one value-moving cheat is the **laundering** — an ungrounded giver-signed release runs the wave to the payee though nothing timed out (`scratch-LocalByzLaunder`, witnessed) — still ≤ +1, exploiting the payee-sink, not breaking containment. | Same ceiling; coalitions **do not stack** — internal edges cancel, external edges bound (`CoalitionCeilingA` ≤ 1 at `{D,E}`, `{C,D}`-N6, `{A,D}`; `CoalitionClawbackA` ≤ 0 at carried recovery-quiet rest; argued + checked). A second colluder buys **reach, not value** (`LocalColludeUV`, N6, witnessed). No side channel is ever needed (adjacent / closing-link colluders are peers). | The payer+payee coalition (`LocalColludePayerPayee`) buys **timing, not depth**: it can only *time* the known `BoundL + 1` overlift and choose its honest victim (`scratch-LocalByzTimedOverlift`, witnessed), never overlift more (`OverliftShapeL` green under attack). With the reassert licence **carried**, even the value gain collapses to 0 — timing is all that is left (argued). | Nothing to spring — the confirmation is value-inert, so suppressing it is just the walk-away unwind, already priced (**argued**; the L2b attack leg is not separately run). |
| **What proof remains** (self-proving / attributable / nothing) | A signed release is **attributable cooperation evidence** (every chit carries its signer in `by`), but its **absence proves nothing** — a silent receiver and a dead one are the same observable (C9); the giver locked by a silent receiver **cannot even demonstrate the silence** (§ 13.48961 finding 11). Nothing self-proving. | Same, and the carried chit **outlives its carrier** (`scratch-LocalCarriedHandoffCD`, witnessed). The **laundering** leaves attributable C2 evidence **but only to a chain audit** (`scratch-LocalByzFalseCarryFires` / `CarryOrderedChainL`) — the direct partner sees a well-formed chit it cannot locally refute (the C9 caveat on an otherwise-C2 proof). | The confirmation is **not a whole-route proof** (`scratch-LocalConfirmNotProof`; the remote-clash sharpener `scratch-LocalConfirmRemoteN5`, witnessed) — one more attributable signed fact, which can even travel *without* the evidence it attests (`scratch-LocalBlindConfirmW`, steered witnessed). | Same as L2a — the confirmation is a claim *about* evidence, not a settlement certificate. **The one self-proving cheat (any variant, recovery armed): the double-sign** — a byzantine payee signing both C and NC hands any honest node a portable, attributable, self-proving licence (`scratch-LocalByzBothFaces`, witnessed); recovery reverses onto the offender (`RecoveredEvenA`). *Signing two things proves itself; signing nothing proves nothing.* |
| **What still gets stuck** | **The stuck-give trap**: a party can always surrender its own *receipts*, it can never free its own *gives* — a give pending with its only releaser dark is locked **forever** (`scratch-LocalStuckGiveBS` / `scratch-LocalIsolatedStuckTB`, witnessed), carrying dead reserved capacity (H1, **reasoning**). `SeekFirst` converts "one party short" into "everyone payer-side stuck" (§ 13.48961 finding 9) — it relocates the harm, never removes it. | The trap **dissolves for live parties**: the carried release frees a giver with **no live partner at all** (a self-signed release is self-seen — `scratch-LocalCarriedIsolatedCT`, witnessed; R30 strengthened to "frees even when every partner is dark"). What stays stuck: the loss **parked on a dark party** the wave cannot cross to. | The **lost confirmation**: the payer signs then crashes before any push, the confirmation is unlearnable forever, the payee never ships — **stuck, not short** (`scratch-LocalConfLostDarkW`, steered witnessed); a liveness cost, never a value cost. | As L2a, **plus**: "when may I ship?" has **no held-evidence answer at all** — the sufficient fact is god's-eye `AllCommittedCleanL` (`CleanStaysCleanL`), whole-route knowledge the payee cannot locally have — so an honest payee can wait forever on a route it cannot certify. *(All variants inherit payee-decides' standing stall: a silent payee strands every participant; the decision layer adds no new stall, one decider having no ties.)* |
| **The worst overlift** | **None** — nothing revives a released tally's value (`ReleaseFreesGiverL` / `NoReassertL` positive). Capacity stays exact. | **None** — unchanged from L0 (`ReleaseFreesGiverL` / `NoReassertL` positive in every carried config). | **`ReservedL = 2 = BoundL + 1` at an honest giver** (`scratch-LocalOverliftProbe`, 60-state witness): a released give frees capacity, a second lift reuses the room, the confirmation lands, the payee reasserts, and the re-taken unit stacks on the reused slot. `OverliftShapeL` pins the reassert as the **only** road past `BoundL` (bounded + sim); the ceiling **excess ≤ 1 per tally** is **argued** (`Exposure1L, Exposure2L ≤ 1`) — the same one-unit shape as the silence rule's H1 overlift. The per-party cap and the cut-off race are priced in § 13.48953, cited not re-run. **Ran payment shape only** (the ring confirm config kept lift2 off). | **None** — `ProbeNoOverliftL` holds *positively* with lift2 armed (`LocalConfirmRaceB`): freed capacity, once reused, is never re-taken because nothing re-takes it. Capacity stays exact; the price is paid instead as the ship-loss (row 1). |
| **Who must be trusted or online** | The **payee alone** decides (sole voter — no majority, no referee of any kind), and the **payer** must be online to sign the confirmation (a lost one strands the ship — L2). **Also the receiver**: the release is two-party, so a release needs the receiver online (a silent receiver is the stuck-give trap). | As L0, **minus the receiver dependence**: a giver frees its give **unilaterally** once it has seen a release on its receive — self-release needs **no live partner at all**. Decider and payer only. | As L1. **Safe to ship rests on the payee's own held confirmation** — no live partner needed (§ 13.48963 finding 1). | As L1. **Safe to ship rests on whole-route knowledge the payee cannot locally have** — effectively it must trust the route is clean without being able to verify it (§ 13.48963 finding 1). |

### Beside the six rules already studied

The same six axes over the alternatives, terse — each cell is a pointer into that rule's own section
(today / commit-wins: § 13.487; recovery: § 13.4883; payee-decides and payee+referee: the § 13.4883
companion table + §§ 13.489–13.4892; silence: § 13.4895), not a re-derivation.

| Axis | today (`current`) | commit-wins | recovery | payee-decides (cand. 1) | payee + referee (cand. 2) | silence (timeout-and-recover) |
|---|---|---|---|---|---|---|
| **Short, how long** | Any honest party **forever**, with **zero** byzantine voters — one equivocator splits the route permanently (`SettlementRefusalSplit` / `CurrentHonestRefuse`, witnessed) | Parties the **proof cannot reach** — a crashed party, a segment behind two cuts (`CommitWinsTwoCuts`, bounded); everyone reached **heals** (`CommitWinsConverge`, exhaustive) | **Nobody honest at recovered quiescence** (`SettledNoHonestShort`, bounded + sim); edges: a cheating referee's honest **nominator** (witnessed), proof-unreached parties (argued), a self-staller (C12) | **No honest party** in any checked case (`SettledNoHonestShort`, bounded + sim); a cheating payee forfeits (`XPayeeGetsNothing`, witnessed). Failure is **stranding**, not shortness | **The payee, by design** (forfeits an expired-un-receipted commit); a byzantine referee can force that on a clean lift (witnessed); the **ordering theft** pinned an honest intermediary at −1 until § 13.48954's licence healed it (`FullUnwindEvenPR`, bounded + sim) | During silence **nobody** (H1); one permanent silence strands a partner **−1 transiently, then heals** (`ProbeNoStrandSS` / `ProbeNoSilentRatifySS`, witnessed); two silences pin one honest unit **forever** (`ProbeNoIsolatedShortW`, witnessed) |
| **Colluders / gain** | **One participant, `f = 0`** — the refusal split is *free*; the wrong-side partner bears it, permanent (argued) | `f_flip = max(0, CommitNeed+VoidNeed−V)` equivocating voters to time a late flip; gain = **timing**, not chit value (closed-form + witnessed) | Every checked abuse nets **≤ walk-away** (`ColludePinned` = −1, bounded + sim) — except a byzantine **referee** moving −1 onto its nominator at zero cost (witnessed) | **No one to collude with** at the decision layer — cheating alone costs the payee its own payment (witnessed); the lever is timing | referee+payer = walk-away (`ColludePayerBal`, bounded + sim); **referee+payee = the study's one theft, +1 off an honest intermediary** (witnessed) — closed to 0 by § 13.48954 | **No coalition beats walk-away** once the frozen-wave fix is armed (`FullUnwindEvenPR` / `ColludePayerBal`, § 13.48954) |
| **Proof remains** | **Nothing** — a void lock may stand with zero `NC` votes behind it (`VoidSafety` violated, witnessed) | The **self-proving commit block** (R25/R26) on every committed tally (exhaustive kernels) | Commit-wins' block **plus the double vote as permanent attributable evidence** (`RecoveryStable`, bounded + sim) | The commit block and **nothing else** — the payee holds the only pens, so a hung lift leaves **no evidence of death** (C9, argued) | The commit block **plus the referee's two dated facts** — a receipt makes commit permanent, an expired is **evidence of death** (C9 improved); god's-eye caveat | A reverse chit **never proves a lift dead** — a timed-out tally re-asserts when the commit returns (`ProbeNoSilentReassertSS`, witnessed); only a signed void settles death, and the rule keeps none (C9) |
| **Still stuck** | Honest ties / silent voters / deadline stalemates — **plus** the permanent splits, worse than stuck | `stuck(commit-wins) ⊆ stuck(corrected)` — honest ties / silent voters / stalemates only (exhaustive lassos) | Commit-wins' decision-layer residue unchanged, plus one value-layer stall (the `equiv-submajority` stranded wave, witnessed) | **Everything the payee ignores, forever** — a silent payee strands every participant (`LivePayeeSilent` / `NothingEverLocks`, witnessed / bounded) | **Strictly less when the referee answers** (expired ends hung lifts); a *silent* referee degrades to candidate 1 (bounded) | A timed-out lift is **never known finished** without a signed void (C9); **no re-assertion cut-off** (it would reintroduce the deadline straddle, witnessed) |
| **Worst overlift** | **None** — every lock is final, so no late flip and no overlift window | **The late-flip exposure** — a lift treated as cancelled turns committed at the cheat's chosen time; H1 damage is **reasoning** (witnessed flip). This is what motivated recovery | Lets the payer side **claw back** commit-wins' late-flip value (bounded + sim) — the H1 damage repositioned onto the offender | Commit-wins' late-flip window (timing lever), H1 damage **reasoning**; no new overlift of its own | Commit-wins' timing lever; the referee adds timekeeping, not an overlift | `ReservedO = Bound + 1` at an honest giver (withhold-then-reveal, witnessed), bounded by the per-party `Cap` (`SilenceOverliftCap`, bounded + sim) — the cap trades overlift risk for stall risk |
| **Trusted / online** | A **voter set** (majority or whoever the tally named) — today's `settlesUnder` | A **voter set**; a dishonest voter majority keeps full C6 power under every rule | A **voter set**, and whoever **nominated** a referee bears its misbehavior (the one honest-short edge) | The **payee alone** — must be online or everyone strands | The payee **and a trusted referee** — the referee's solo worst is priced to the payee that chose it | The **voter base** (ran both payee-decides and strict majority); **commit outranks timeout** — the exact inverse of local lift's ranking |

### Where the local-lift design leaves the whole study

It is the first design to collapse the trusted set to **the payee alone** *and* give a giver a
unilateral way out from under a silent partner (the carried release) *and* — under L2a — make the
payee's **own held confirmation** a sufficient signal that it is safe to ship, all with **no
referee and no voter count**. Its defining choice is the inversion of the silence rule: here
**release outranks commit** (a timeout frees the giver for good), where silence had **commit
outranks timeout** (a late commit revives) — the *same* reachable strand state, opposite verdict
(§ 13.48961 finding 3 against § 13.48951). On the walk-away axis it reaches the standing the
recovery, payee-decides and fixed-silence rules reach — **no coalition beats walking away**
(`UnitRangeA`, `CoalitionCeilingA`, bounded + sim across all ten attack configs) — and it reaches
it with no referee, so the payee+referee candidate's one theft (§ 13.4892, +1 off an honest
intermediary) has **no analogue here**: the sole decider has no co-decider to bribe.

What it costs that the siblings do not: the **two-party release alone (L0) breaks containment** —
an honest party two seats from a silence ends short with no tally to the silent node
(`scratch-LocalRemoteShortBSW`, C5 broken), a regression today's rule and recovery do not have on
that shape — and **only the carried release (L1) repairs it**, by routing the loss onto the payee
(the design's sink) or a dark party rather than a referee. **L2a** then buys the payee a held
ship-signal at a **bounded, one-unit, L2a-only overlift** (`BoundL + 1`, the silence rule's H1
shape licensed by a confirmation rather than a bare commit); **L2b** keeps capacity exact but
leaves the payee with **no sufficient held signal** and a ship-loss that is final. The irreducible
residue, the price of local reality with no referee: a **silent payee still strands the lift**
(inherited from payee-decides), a **lost confirmation strands the ship** (L2 finding 6), and a loss
**parked behind a dark party** is unrepairable by anyone alive. Reported, not decided.

**Bearing, by id.** **R5** — the closing link is a payee→payer *message* path, not a tally; with
the direct channel off the payer learns **nothing, commit or void** (`LocalDirectOff` /
`PayerStrandedOff`, **exhaustive**), and the confirmation is one more attributable signed fact, not
a route-wide certificate. **R22** — convergence: a tally's value is a function of (edge, release,
reassert) alone, order-independent, and reconnection-replay convergence carries L0→L1→L2
(`ConvergesL` / `ConvergesL2` green everywhere). **R26** — the self-proving block proves itself; a
single relay cannot hide the commit, the closing link routes it around (§ 13.48964 finding 3b).
**R27** — bound to propagate: the carried release/token and the confirmation re-gossip in
`Push`/`Deliver`'s exact shape, and the chit outlives its carrier. **R30** — progress: a stalled
giver frees its own reserved credit (L0), and L1 strengthens this to *even when every partner is
dark*; that freeing is the whole point of the release — and exactly what L2a's reassert exploits.
**R31** — the ledger is append-only (`LedgerAppendOnlyL`), chits are evidence-ranked, and every
carried chit names its signer (attributable). **C2** — consequences on the actor: the double-sign
is self-proving and recovery reverses onto the offender (`scratch-LocalByzBothFaces` /
`RecoveredEvenA`); the laundering is attributable **only to a chain audit** (the C9 caveat).
**C4/C5** — containment: **broken by L0** (the remote short), **restored by L1**
(`CarriedContainmentL`); the loss then lands only on the payee (exempt by design) or a dark party,
and the laundering exploits that payee-sink exemption rather than breaking it. **C6** — the "voters
are the exception" warning has no bite: the payee is the *only* voter, so there is no voter majority
to turn byzantine (contrast every voter-set rule, and candidate 2's referee). **C7** — the party
that chose the voter set bears its misplaced reliance: the payee is its own sole nominator, so the
ship-loss (L2b) and forfeit (L1) landing on the payee is C7 exactly. **C8** — a committed outcome
vs a released one is settled by the ranking (release › unconfirmed commit under L0/L1; confirmation
› release under L2a), the inverse of silence's commit › timeout. **C9** — silence and outage are
indistinguishable, withholding leaves no signature, and only the double-sign escapes this gap — the
recurring finding of the adversarial study. **C11** — the race: `Vote` is not clock-guarded, so a
commit in flight when the window opens always races the release; **Grace narrows the window, it
cannot close it** (`scratch-LocalRaceProbe`, `scratch-LocalGrace1`, `scratch-LocalConfirmGrace1`,
witnessed). **C12** — a party that stalls or drops the wave itself is short by its own hand (the
dropout sink, the lost-confirmation crash). **C13** — the raced commit still arrives and ratifies,
it just moves nothing; no decision-layer stall is added. **H1** — the capacity layer
(reserve / free / reuse / re-take): the release frees capacity, the L2a reassert re-takes it
(`BoundL + 1`), the L0 stuck-give lock carries dead reserved capacity, and L1 dissolves that for
live parties — all **reasoning** where it touches goods, since goods are off-model.

**Argued vs run.** Every verdict above is a **bounded BFS (depth 11–16) + sim** leg or a
**witnessed** probe — breadth results over the explored prefix, never exhaustive — with the single
exception of `LocalDirectOff` (**exhaustive**, 893,658 distinct states, full depth 30,
`PayerStrandedOff` holding; re-run byte-identical across L0/L1/L2/adversarial, which is itself the
regression that the frozen layers add zero reachable states). Both **route shapes** ran — payment
(`LocalConverge` / `LocalCarriedPayee` / `LocalConfirmPaid` and the attack polylines) and circular
(`LocalCircular` / `LocalCarriedCircular` / `LocalConfirmCircular` / `LocalByzCircular`) — and the
study reached **N = 5** (`LocalBreakSilent` / `LocalConfirmN5` / the N5 attacks) and **N = 6**
(`LocalColludeUV`). A handful of deep witnesses needed a **steered** generator
(`LocalBreakSilentWitness`, `LocalTwoBreaksWitness`, `LocalCarriedDropMidWitness`,
`LocalBlindConfirmWitness`, `LocalConfLostWitness`); each is a genuine reachable state of its
unsteered spec (restriction only removes behaviours — soundness in each witness module's header),
and the unsteered no-hit legs are recorded in the owning subsections. The **argued / reasoning**
cells, called out where they appear: the walk-away coalition ceiling (an edge-sum argument plus
three checked instances), the L2a overlift ceiling (a witnessed worst plus a two-line
`Exposure ≤ 1` argument), the windfall location (read from witness traces, pinned by no invariant),
and all of the "safe to ship" and reserved-capacity conclusions (one layer outside the model, since
"shipped" = the payee holds the confirmation and goods are off-ledger). **No exhaustive leg exists
for any carried, confirmation, or attack config** (the token/confirmation breadth puts even the
4-node base past an agent-runnable exhaustive run — a human/CI batch could close that); and the L2a
overlift ran the payment shape only. No run was invented for any cell: where a shape or a layer was
not modelled, the cell says so.

## 13.62 local lift — release spacing as a formula: the safe gap by position and route length

§ 13.48972 (Q1 geometry) left the safe spacing stated "in one shape": past a dark relay the five-party
route with the relay one seat from the payee needed `Step ≥ (3·Delay + 1)/2`, not the intact-route
`Step ≥ Delay + 1`. This section turns that one shape into a general formula a party can compute from
quantities it actually holds — its own position on the route and the route's length — and checks the
formula in the model at four and five parties, Delay 1 and Delay 2.

**What a party knows.** A party cannot know *where* a break is (silence and outage are
indistinguishable — the recurring § 13.48964 C9 finding). It knows only its own position on the route
and the route length, both readable from the signed record. So the spacing rule must be safe for *every*
break placement at once, which means it must hold against the worst break the route admits.

**The deadlines, restated.** Each tally releases at `ReleaseTimeL(e) = Expire + Grace + PositionL(e)·Step`
(the model's `PositionL(e)` is 0-based — the payee's own receive-tally is position 0, rising toward the
payer). The commit proof starts at the payee (who votes commit by `Expire`) and walks the message ring
one hop per `Delay`. The message ring has **`N` edges for both route shapes** — on a payment route the
`N − 1` tally edges plus the payee→payer closing link (a message channel, not a tally); on a ring the
`N` tally edges already close the loop — so the message-hop geometry is the same `N`-node ring either
way, which is why the formula does not depend on the shape. The receiver of the tally at position `p`
sits `p` hops from the payee the short way (along the route) and `N − p` hops the other way (the detour
over the closing link).

**The derivation (Grace = 0, one dark party in the worst seat).** With one party dark and placed
adversarially, the proof is forced onto whichever intact path is left — the longer one, *provided* that
path has an interior node the adversary can kill:

- `p = 1` (receiver adjacent to the payee): the short path is a single hop with **no interior node**, so
  no detour can be forced. Worst arrival `1·Delay`, safe iff `Step > Delay`, i.e. **`Step ≥ Delay + 1`**.
- `p ≥ 2`: the short path has an interior node, so the adversary can force the `N − p`-hop detour. The
  receiver must get the proof *before* its deadline (strict — a same-tick arrival loses the race, below):

  ```
  Expire + (N − p)·Delay  <  Expire + Grace + p·Step      ⇒  (with Grace = 0)  p·Step > (N − p)·Delay
  ```

`(N − p)/p` falls as `p` grows, so among detour-able seats the **worst is `p = 2`**, and that one
constraint implies every larger-`p` seat. The whole route is therefore safe iff the worst seat is:

```
WORST-SEAT CONSTRAINT  (participants N, delivery bound Delay, Grace 0):
    2·Step > (N − 2)·Delay          # detour-corrected; dominates for N ≥ 4
    Step   > Delay                   # intact floor;       dominates for N ≤ 3
  ⇒ Step_min(N, Delay) = max( Delay + 1 ,  floor((N − 2)·Delay / 2) + 1 )
```

`Grace` only adds slack (it is `Grace + p·Step` on the right), so stating the bound at `Grace = 0` is the
conservative form: a rule set with `Grace > 0` is strictly safer. For `N = 5` this reproduces § 13.48972's
`(3·Delay + 1)/2` exactly (`(N − 2)/2 = 3/2`).

**The four cases checked.** Each case is confirmed the same way as the § 13.48972 greens: a **green**
config whose generic strand invariant `ProbeNoStrandL` holds as a positive invariant at `Step = Step_min`,
and a **witness** config where `ProbeNoStrandL` is violated at `Step = Step_min − 1` (the strand lands on
a real honest party). Two greens and two witnesses already existed (§ 13.48972); the Delay-2 greens and
the N4/Delay-2 witness are new here. All runs TLC 2026-12-10, same jar/machine, 4 workers, `-fpmem 0.5`,
`-metadir` under `/var/tmp/tlc` (deleted after recording). "bounded (time-cut)" is a BFS stopped on a
6-minute timer with the queue still growing — a snapshot, **never a complete search** (the counts are not
reproducible — the
[`tallynet-formal-bounded-counts-are-time-cuts`](runs.md) convention); "sim" is `-simulate -depth 80`.

| N | Delay | detour term `⌊(N−2)·Delay/2⌋+1` | intact floor `Delay+1` | **Step_min** | green at Step_min | witness at Step_min − 1 |
|---|---|---|---|---|---|---|
| 4 | 1 | `⌊2/2⌋+1 = 2` | 2 | **2** | `LocalFallbackTimely` ✓ (§ 13.48972) | `scratch-LocalFallbackTimelyRace`, Step 1 ✓ |
| 4 | 2 | `⌊4/2⌋+1 = 3` | 3 | **3** | `LocalFallbackTimelyD2` ✓ **(new)** | `scratch-LocalFallbackTimelyRaceD2W`, Step 2 ✓ **(new, steered)** |
| 5 | 1 | `⌊3/2⌋+1 = 2` | 2 | **2** | `LocalFallbackSilentTimely` ✓ (§ 13.48972) | `scratch-LocalFallbackSTRaceW`, Step 1 ✓ |
| 5 | 2 | `⌊6/2⌋+1 = 4` | 3 | **4** | `LocalFallbackSilentTimelyD2` ✓ **(new)** | `scratch-LocalFallbackSTDetourW`, Step 3 ✓ (re-run) |

Run stats for the new / re-run legs (greens are time-cut, never complete):

| Config | Shape | Outcome | Run stats |
|---|---|---|---|
| `LocalFallbackTimelyD2` | N4 intact green, Step 3 = Delay + 1 at Delay 2, TL 7 — holding set + `StampBackedL` + **`ProbeNoStrandL` positive** | **no violation** — *on duty-compliant timely schedules* | bounded (time-cut: 21.85 M gen / 5.89 M distinct, depth 17, queue 3.54 M) + sim (3.40 M / 26.4 k traces, time-cut) |
| `scratch-LocalFallbackTimelyRaceD2` | `ProbeNoStrandL` at Step 2 = Delay, **unsteered** | **no hit** in 45.6 M states / 385 k traces (num=400000 -depth 50) — unsteered search cannot reach the D2 race (the longer TL-4 timeline; the Delay-1 N4 race was unsteered-findable) | sim, 560 s, no witness |
| `scratch-LocalFallbackTimelyRaceD2W` | `ProbeNoStrandL` at Step 2 = Delay via steered `LocalFallbackTimelyRaceD2Witness` | **VIOLATED** — the N4 Delay-2 same-tick race; strand at **C**, the payee-adjacent relay ({B,C} released, give {C,D} committed → C = −1) | steered sim, 1.5 k states / 13 traces, <1 s |
| `scratch-LocalFallbackTimelyRelD2` / `...CleanD2` | `ProbeNoReleaseL` / `ProbeNoCleanEndL` under the D2 green constants | both **VIOLATED** — the duty space is not silently empty | sim, <1 s / 2 s (28.7 k states) |
| `LocalFallbackSilentTimelyD2` | N5 one-dark green, Step 4 = `⌊(N−2)·Delay/2⌋+1` at Delay 2, TL 13 — holding set + `StampBackedL` + `ProbeNoStrandL` **and all three one-dark probes positive** | **no violation** — *on duty-compliant timely schedules*; **the detour-corrected spacing restores containment** | bounded (time-cut: 18.21 M gen / 4.76 M distinct, depth 15, queue 2.94 M) + sim (3.32 M / 19.5 k traces, mean trace len 48 — the TL-13 horizon is exercised, time-cut) |
| `scratch-LocalFallbackSTDetourW` (re-run) | `ProbeNoStrandL` at Step 3 = Delay + 1, Delay 2, via steered `LocalFallbackSTDetourWitness` | **VIOLATED** — the naive `Delay + 1` spacing fails past a dark relay; strand at **C** | steered sim, 385 k states / 3.9 k traces, 11 s |
| `scratch-LocalFallbackSilentTimelyRelD2` / `...CleanD2` | `ProbeNoReleaseL` / `ProbeNoCleanEndL` under the D2 green constants | both **VIOLATED** | sim, <1 s / 2 min 19 s (8.87 M states — the clean ending is rare in the TL-13 crash space) |

**Four parties vs. five — where the detour penalty first bites.** At `N = 4` the detour-corrected worst
seat `2·Step > (N − 2)·Delay = 2·Delay` is just `Step > Delay` — identical to the intact floor. The
dark relay buys the adversary nothing there: the worst detour-able seat (`p = 2`) is the payer-side
tally, whose detour is the same 2 hops as its short path, so `Step_min = Delay + 1` at both Delay 1
(= 2) and Delay 2 (= 3). A separate one-dark N4 config is therefore **not** built: at `N = 4` a one-dark
route reduces to the intact bound by this argument. The penalty first appears at `N = 5`: there
`2·Step > 3·Delay`, so at Delay 2 `Step_min = 4` while the naive `Delay + 1 = 3` strands — the existing
`scratch-LocalFallbackSTDetourW` witness (Step 3 / Delay 2), re-confirmed above. `LocalFallbackSilentTimelyD2`
is the matching new positive result: containment restored at Step 4.

**The same-tick boundary is load-bearing.** The discrete `>` (not `≥`) in the constraint is real: at
`Step = Step_min − 1` the detoured (or short) proof arrives on the *same tick* as the deadline and the
release wins the order — which is exactly what every `Step_min − 1` witness lands on. If a witness needed
`Step ≤ Step_min − 2` to strand, `Step_min` would be wrong; none did.

**Restated in route terms (for the rule-set language).** Taking `routeLength := N` (the number of
participants) and `deliveryBound := Delay`, the per-tally form is `p·Step > (N − p)·Delay` for `p ≥ 2`
and `Step > Delay` for `p ≤ 1`; the worst-seat collapse gives two constraints a rule set can state
without referring to any one position:

```yaml
constraints:
  - 2 * step > (routeLength - 2) * deliveryBound   # detour-corrected worst seat (participants = routeLength)
  - step > deliveryBound                            # intact floor (formal: Step >= Delay + 1)
```

**Convention mismatch (reported, not edited).** The model's `PositionL(e)` is **0-based** — the payee's
own receive-tally is position 0. The developer-owned `lift-rules.md` states `position(e)` as **1-based**
("the payee's tally = 1"). The two differ by one. The worst-seat constraint above does **not** mention
`position(e)`, so it is immune to the gap. The convention *does* matter for the per-hop *deadline*
expression already in `lift-rules.md` (`expiry + grace + step × position(e)`): read with a 1-based
`position(e)` that expression puts the payee's own tally one `Step` later than the model's 0-based
`ReleaseTimeL` does. This is flagged for the developer to reconcile in `lift-rules.md` (a developer-owned
file this ticket does not edit); the formal model and this finding use 0-based `PositionL` throughout.

**Ring vs. route (argued, not re-run).** Both greens here are payment routes (polylines with the
payee→payer closing-link message path). The ring is argued covered, not separately run: the message-hop
geometry is the same `N`-node ring for both shapes (above), and L0 finding 7 established that the harm is
route-shape-independent. This is a deferral, not a result — it matches § 13.48972's own ring deferral.
