# The leading mix: payee decides, release as written, recovery — under the final ranking

**Question.** Arm the leading settlement candidate of `../docs/lift-rules.md` § The leading candidate as ONE
piece — the payee is the sole voter, the seek-then-sign fallback release, recovery from a proven double
signature, chits carrying their proof via held/gossip — and rank a release above a late commit **permanently**
(`LateRanking = "final"`, the fixed rank order written at `lift-rules.md` § rank). Then: (1) with the
assumptions kept, does any honest party end short — and can a short party always fix itself alone with evidence
it holds (the audit's stuck-short standard)? (2) When an assumption breaks — a message past the bound, a silent
partner, a late payee — who ends short, and how far from the cause? (3) Can a cheating payee, a withholding
relay, or the two colluding gain more than walking away, and what evidence is left? (4) When does each party's
value become final, and can an honest party act on a value that later changes? Plus the order-free check: is
the value a function of the facts held, independent of arrival order?

The R-repair twin (`LateRanking = "repair"`) and the final-vs-repair comparison are the follow-on study —
see the marked section at the end.

**Setup.**
- The model: `Local.tla` with its 13.6 mix layer (`LateRanking`, `FinalValueL`, `ConvergesMixL`) and the
  13.603 study statements (`FallbackContainmentA`, `CanFixAloneA`, `NeverStuckShortMixA`,
  `NeverStuckShortRestA`, `ProbeNoReverseOnReleasedL`). All mix configs: sole payee voter
  (`CommitNeed = VoidNeed = 1`, commit-wins), `SeekFallback`, `RecoveryEnabled` (`equiv-any`),
  `ReleaseEnabled`, `LateRanking = "final"`, `TimeLimit` minimal for the payer-side deadline.
- A tally's **value** here is `BalA`'s per-edge effect: value moved iff the original lift chit is on the tally
  and no release chit is (or a reassert revives it — dead under R-final), and no recovery chit reverses it.
- Shapes: payment routes `⟨A,B,C⟩` (payer A, relay B, payee C), `⟨A,B,C,D⟩` (payee D; relay B is REMOTE from
  the byzantine payee's neighbourhood — containment is a real question at this size, vacuous at 3),
  `⟨A,B,C,D,E⟩` (bounded only), and a 4-ring `⟨A,B,C,D⟩` with the byzantine originator as payer = payee =
  sole voter. `LocalMixTimely` is the kept-assumptions leg: the three-duty timely wrapper (decide by expiry,
  act by deadline, forward facts; delivery within `Delay`) over the honest 4-party route, recovery armed.
- Fault legs over the 3-party carrier: `Crashed = {B}` (silent relay), `Byzantine = {B}` (withholding relay —
  no vote face of B exists, so recovery is structurally dead there), `Byzantine = {B, C}` (payee + relay
  colluding; their one external tally is `{A,B}`).
- Search strength: the 3-party **honest** carrier is a complete search (45 min, recorded by the 13.6 model
  ticket). Every **byzantine** carrier is bounded + simulation: the 3-party byzantine complete search was
  measured intractable on 8-core/15 GB hardware by the model ticket's review, and this study corroborates at
  4 parties (see Caveats — deferred exhaustive runs). Witness probes are plain-BFS counterexamples (minimal
  traces) unless marked simulation.

**Results.**

| Claim tested (plain words) | Result | How searched | Configs |
|---|---|---|---|
| Assumptions kept (timely duties, honest, recovery armed): nobody short at any fallback rest; the full holding set incl. the rest-form stuck-short test and no-strand as POSITIVE invariants | holds | bounded (depth 16) + simulation | LocalMixTimely |
| Arming recovery beside the release changes nothing when nobody can equivocate (recovery structurally dead) | holds | complete at 3 (model ticket) / bounded at 4 | LocalMix3Honest, LocalMix4Honest, LocalMixTimely |
| The audit's ONE-STEP stuck-short test (`NeverStuckShortMixA`), restated over gossip-carried proof | **fails everywhere, timely included — by the in-flight transient, not only by the loss** (see How it fails) *(amended by 13.6335: the transient is a gossip-only artifact — with `ChitCarriesProof` (the audit's Carry) armed it vanishes, and the one-step test becomes a usable POSITIVE invariant on the timely leg; see Audit re-check)* | witness found (BFS, minimal traces 10–13 states) | scratch-LocalMix3{Honest,}StuckShort, scratch-LocalMix4StuckShort, LocalMixTimely (first run) |
| Free schedules, NO cheat, NO crash: an honest live relay ends short at the fallback rest, and no evidence that could ever fix it exists — **the loss is permanent under the final ranking** | **fails — the headline** *(amended by 13.6335: re-confirmed with both omitted design pieces armed — but via the DEADLINE arm, not the seek arm; 13-state trace at 3, 17 at 4 — see Audit re-check)* | witness found (BFS, 11-state trace at 3 parties, 15 at 4) | scratch-LocalMix3HonestFbContain, scratch-LocalMix3HonestRestShort, scratch-LocalMix4HonestFbContain |
| Recovery repairs the late-message short | **no** — no double signature means no reverse licence; under R-final the held commit proof licenses nothing either (`NoReassertL`) | argued from the witnesses + licence guards | same as above |
| The short party is ADJACENT to the broken assumption: its own receive-tally released, its own give-tally ratified (C3/C4) | holds in every witness | witness found | scratch-LocalMix3SilentShort, scratch-LocalMix4HonestFbContain |
| A live withholder and a dark partner leave the payer the identical record — nothing (C9) | witness found (3-state trace) | witness found | scratch-LocalMix3Refuser |
| The C11 race: a tally released first and ratified after — the edge says commit, the value stays none | witness found (13-state trace) | witness found | scratch-LocalMix3Race |
| Payee double-signs: an honest party holds the double vote (attributable evidence) | witness found | witness found | scratch-LocalMix3BothFaces |
| Payee double-signs: the full unwind is reachable and at the recovered rest every honest party is even — the cheat forfeits | holds (`RecoveredEvenA`) + witness (`ProbeNoFullRecovA` violated) | bounded + simulation / witness | LocalMix3, LocalMix4, LocalMix5, LocalRingMix4; scratch-LocalMix3FullRecov, scratch-LocalRingMix4FullRecov |
| But at a fallback rest the victim can sit short with the proof NOT yet in honest hands — the cheat showed each neighbour one face only; the double assembles only by gossip | witness found (13-state trace at 3, simulation at 4) | witness found | scratch-LocalMix3RestShort, scratch-LocalMix4RestShort |
| A PROMISE double-face (P/NP) licenses no reversal — only VOTE equivocation enters the recovery proof | observed in the 4-party rest-short witness | witness found | scratch-LocalMix4RestShort |
| No single cheat or coalition beats walking away: every balance in −1..1; the {payee, relay} coalition's external sum in −1..1 | holds (`UnitRangeA`, `CoalitionWalkAwayMixL`) | bounded + simulation | all mains; LocalMix3Collude |
| The withholding relay's +1 (receive live, give dead) is reachable — but only stands against a payee that never ratifies; a live payee holds its own deciding vote and self-ratifies | witness found + argued | witness found | scratch-LocalMix3RelayGain |
| A value, once final, never changes (`FinalValueStableL`); honest payee: committed-clean and released tallies become final mid-run; byzantine payee: nothing below a reverse is strictly final (A21) | holds | complete at 3 honest (model ticket) / bounded elsewhere | LocalMix3Honest, LocalMix4Honest, LocalMix3, LocalMix4 |
| Order-free: the value is a function of the facts held, not arrival order (`ConvergesMixL`); the one first-wins lock is the node's decision/edge settle, and it does not reach the value path | holds | bounded + simulation everywhere; complete at 3 honest | every main config |
| Reverse and release on ONE tally (either order) read none once — no double count | witness found + `OneUnitFloorL`/`UnitRangeA` green alongside | witness found | scratch-LocalMix3RevOnReleased, scratch-LocalMix4RevAfterRel, scratch-LocalRingMix4RevOnReleased |
| Releases have no wave order: two tallies released independently | witness found (honest carrier; the byzantine carrier reaches at most ONE release — see Caveats) | witness found | scratch-LocalMix3RelWave |
| The clean all-committed ending is reachable in every carrier (non-vacuity of the rest laws) | witness found | BFS at 3; simulation at 4/5/ring/timely | scratch-Local{Mix3,Mix4,Mix5,RingMix4,MixTimely}Clean |
| Ring, byzantine originator: full unwind reachable; everyone even at the recovered rest; the one remote party C is never short in any checked state | holds + witness | bounded + simulation | LocalRingMix4, scratch-LocalRingMix4FullRecov |
| Silent relay / withholding relay / collusion legs keep the whole holding set | holds | bounded + simulation | LocalMix3Silent, LocalMix3RelayHide, LocalMix3Collude |
| Switched off, the pre-existing model is byte-identical | holds — exactly 6,099,717 / 893,658 / depth 30, twice this session (before and after the 13.603 definitions landed) | complete | LocalDirectOff |

**How it fails.**

- *The headline — a late message alone, permanent (11 states, honest 3-party carrier, free schedule).*
  Everyone promises; the promises gossip. Payee C votes commit and ratifies its receive-tally `{B,C}` — the
  original lift chit lands, C is paid. C's commit vote toward relay B is still in the network. B, whose own
  give is now dealt with (`OwnGivesDoneL` — the seek-then-sign window's early arm) and who holds no commit
  proof, signs the release on its receive-tally `{A,B}`. Rest: B gave one unit (ratified), receives none
  (released). Under the final ranking the release can never be outranked by the commit proof when it arrives;
  no equivocation exists anywhere, so the reverse licence can never form. **B is short one unit, forever.**
  No party cheated, no party crashed; one message was slower than one signature. At 4 parties the same shape
  shorts relay C (15 states): payee paid, both relays released their receives, C's give ratified. Both the
  commit-then-release order (this trace) and the release-then-commit order (the C11 race trace) reach the
  same rest.
- *The in-flight transient that the one-step test cannot tell from the loss (10 states honest, 13 timely).*
  The instant the payee ratifies its receive, the relay one step toward the payer is arithmetically short and
  does NOT yet hold the commit proof — the proof is one `DeliverL` away. The audit model never shows this
  state: its `Record` shows the proof to the tally partner atomically (`Carry`; the audit's own `nocarry4`
  run is violated for exactly this reason). This model carries proof by gossip, so `NeverStuckShortMixA` —
  quantified over EVERY reachable state — fires on normal progress even under the timely duties. The duties
  bound the transient; they cannot abolish it. The statement that separates transient from loss is the rest
  form `NeverStuckShortRestA` (every tally ratified or released, recovery quiet): green on the timely leg,
  violated on free schedules by the permanent-loss witness above.
- *The cheat's rest-short: evidence exists but not yet in honest hands (13 states, byzantine 3-party carrier).*
  Byzantine payee C signs both vote faces but shows B only the favourable ones (commit + promise). B ratifies
  its give from the genuine commit proof; B's receive releases at its window. At the rest B is short holding
  C's commit vote and promise — but NOT the no-commit face, so `equiv-any` licenses nothing *in B's hands at
  that state*. The double is held by the cheat and sits in flight toward A. Once gossip assembles any honest
  copy of both faces, the reversal licence forms, the wave runs, and the recovered rest is even
  (`RecoveredEvenA`, `ProbeNoFullRecovA` violated) — the cheat's harm is repairable; the schedule's harm
  above is not. At 4 parties the same witness also shows the victim holding a PROMISE double (P/NP), which
  licenses nothing: only vote equivocation enters the recovery proof.
- *The C11 race (13 states).* Relay B's receive-tally releases at its deadline; the commit that was in flight
  lands after and commit-wins flips the edge's word to "commit" — but no original lift chit can land beside a
  release under the final ranking, so the value stays none. A party that reads the edge's WORD rather than the
  VALUE would ship against money that never moved. The release keeps the money; the word and the value
  disagree on purpose — this is where `BalL` and the release-blind digest diverge.
- *Refusal = outage (3 states).* Two clock ticks past the payer's deadline, its give-tally pending and
  unreleased, its receiver live. From the payer's chair a live refuser and a dark partner have produced the
  identical record: nothing (C9).
- *The withholding relay's +1 (11 states).* Byzantine relay B forwards the payee's commit vote toward payer A
  and sits on its own give. A ratifies: A's give is live (+1 to B), B's give is dead. `BalA(B) = +1` — exactly
  one direct-partner default, never more (`UnitRangeA`). It stands only while the payee has not ratified: a
  live payee holds its OWN deciding vote and ratifies its receive without B's help; a crashed payee is the
  one-unit outage loss its direct partner accepted (C4).

**Finality (question 4, in plain words).**
- Honest payee, clean run: each tally's value is final the moment it is ratified (committed clean — no release
  can land on a ratified tally, no reverse can ever form). The payer's and each relay's money is certain at
  their own tally's ratification; nobody waits on a wave.
- Honest payee, fault runs: a released tally's none is equally final under R-final (no reassert licence
  exists). So every rest value in the honest space is final — which is exactly why the late-message loss is
  permanent: finality and repairability trade off directly (A21 conflict, re-confirmed with recovery armed).
- Byzantine payee: nothing below a reverse is strictly final (A21) — `FinalValueL` grants finality only at
  `recov[e]`. An honest party that ships against a committed-clean tally while its payee can still be proven
  a double-signer is acting on a value a reverse may yet zero; the attributable double vote it will then hold
  (`ProbeNoBothFacesA` witness) is its evidence, and the recovered rest makes it whole (`RecoveredEvenA`).
  The hazard that remains even with an honest payee is the C11 word/value split above.

**Lift-model statements this bears on** (ids as `docs/lift-model.md` defines them).
- **A21 (harm repairable).** The final ranking breaks it for schedule-caused loss: the late-message short is
  permanent, witnessed with recovery armed (the recovery layer repairs only PROVEN-equivocation harm). This
  re-confirms, in the one-piece mix, the open decision `findings/summary.md` § Open records.
- **C3/C4 (harm falls on direct partners, at accepted risk).** Held in every witness: the victim's own
  receive-tally released, its own give ratified; one unit; adjacent to the late/withheld message or the dark
  partner — measured to the broken assumption, not to the cheat.
- **C5 (no propagation past a direct partner).** At 4 parties the remote relay B was never the victim in any
  checked state of the byzantine carrier (bounded); on free schedules ANY relay can be the victim of its own
  late message — the loss sits beside the late strand, not beside the cheat.
- **C9 (silence indistinguishable from outage).** Witnessed under the fallback deadlines (3-state trace).
- **C11 (clocks need not agree).** The release/commit race is reachable at any grace; witnessed; the value
  stays none and the digests diverge by design.
- **R31 (ring: circuit intact, everyone even).** Ring witnesses and rest laws green (bounded): full unwind
  reachable, recovered rest even, the single remote party never short in any checked state.
- **A20/attributability.** The double vote ends in honest hands (witness); a false release is receiver-signed
  (`ReleaseByReceiverL` green everywhere); the withholder leaves nothing attributable (C9) — its gain is
  walk-away-sized and collapses against a live payee.

**Caveats — read before citing a green.**
- **Complete searches exist only where stated.** This study's complete results: `LocalDirectOff` (byte
  identity, twice) and the 3-party honest carrier (model ticket, 45 min). Every byzantine-carrier green is a
  bounded time-cut + simulation; the bounded state counts are timeout snapshots, not proofs. **Deferred
  exhaustive runs** (streamed, checkpointed, queue still growing linearly when cut): `LocalMix4.cfg` (18 min
  over two `-recover` chunks: depth 13, 10.35 M distinct, queue 7.9 M, ~0.7 M distinct/min — strictly larger
  than the 3-party byzantine frontier already measured intractable; corroborating single-invariant cut:
  13 min to depth 14, 137 M generated / 33.4 M distinct), `LocalMix4Honest.cfg` (18 min over two chunks:
  depth 16, 9.98 M distinct, queue 6.0 M), `LocalMix3.cfg` and `LocalMix3Repair.cfg` (model ticket). A bigger
  box with `-checkpoint` is the stated path to upgrading these.
- **`NeverStuckShortMixA` is not a usable positive invariant over this model**, timely or not — the in-flight
  transient above. Treat its violations as what they are (two distinct shapes: transient and loss); the rest
  form `NeverStuckShortRestA` is the meaningful test and is what `LocalMixTimely.cfg` holds. Its fix-alone
  leg (`CanFixAloneA`) reads "can run the recovery wave itself over tallies it is an endpoint of"; the strict
  one-step reading (wave already arrived) mislabels a 3-party victim that can save itself with two attaches
  on its own two tallies.
- **`CarriedContainmentA` is near-vacuous under the fallback release** — its carried-rest conditioner
  (`CarryRestA`) is false at exactly the loss states (victim's receive released, give NOT released), which is
  why the main holding sets stay green while `FallbackContainmentA` catches the loss. The mains' green on it
  is a weak pass; cite `FallbackContainmentA` / `NeverStuckShortRestA` instead.
- **The byzantine 3-party carrier reaches at most ONE release**: `SignRelease` is honest-only and the sole
  honest receiver is B — so any probe needing two releases or a payee-signed release must run (and here ran)
  over the honest carrier.
- **`RingCarriedEvenA` / `RecoveredEvenA` conditioners**: `RecoveredEvenA`'s non-vacuity is witnessed
  (`ProbeNoFullRecovA` violated on both route and ring); `RingCarriedEvenA`'s carried-rest conditioner shares
  `CarryRestA`'s weakness above.
- The simulation legs are random walks (depth 60, 4–5 min or 0.5 M-trace cap); "sim green" is absence of a
  found violation, nothing more.

---

## Detailed records

### Main configurations (every run: `./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> [-config <cfg>] <module>`, 4 workers, 3 GB heap)

| Config | Constants that differ | Result | Strength |
|---|---|---|---|
| `LocalMixTimely.cfg` | honest ⟨A,B,C,D⟩, three-duty TSpec, `Delay 1`, `Step 2`, `TimeLimit 5` | holding set green incl. `FallbackContainmentA`, `NeverStuckShortRestA`, `ProbeNoStrandL` positive | bounded 300 s: depth 16, 10.65 M gen / 2.95 M distinct; sim 22.7 k traces / 2.87 M states |
| `LocalMix3Silent.cfg` | honest, `Crashed = {B}` | holding set green | bounded 300 s: depth 18, 17.56 M / 3.31 M; sim 229.8 k traces |
| `LocalMix3RelayHide.cfg` | `Byzantine = {B}` (non-voter: recovery structurally dead, `RecovInertL` green) | holding set green | bounded 300 s: depth 15, 19.47 M / 3.93 M; sim 103.5 k traces |
| `LocalMix3Collude.cfg` | `Byzantine = {B, C}`, + `CoalitionWalkAwayMixL` | holding set green | bounded 300 s: depth 12, 15.23 M / 4.07 M; sim 34.6 k traces |
| `LocalMix4.cfg` | byzantine payee D, ⟨A,B,C,D⟩, `TimeLimit 3` | holding set green as far as searched | **deferred exhaustive** — bounded 2 × 9 min (`-checkpoint 4`/`-recover`): depth 13, 10.35 M distinct, queue 7.9 M growing; sim 19.5 k traces / 3.6 M states |
| `LocalMix4Honest.cfg` | honest ⟨A,B,C,D⟩ | holding set green as far as searched | **deferred exhaustive** — bounded 2 × 9 min: depth 16, 9.98 M distinct, queue 6.0 M growing; sim 48.3 k traces / 4.4 M states |
| `LocalMix5.cfg` | byzantine payee E, ⟨A,B,C,D,E⟩, `TimeLimit 4` | holding set green | bounded 300 s: depth 12, 8.58 M / 2.26 M; sim 8.1 k traces (bounded-only by design) |
| `LocalRingMix4.cfg` | ring ⟨A,B,C,D⟩, byzantine originator A sole voter, `TimeLimit 4` | holding set green incl. `RecoveredEvenA` | bounded 300 s: depth 12, 9.06 M / 2.47 M; sim 11.3 k traces (bounded-only by design) |
| `LocalDirectOff.cfg` | byte-identity comparator (13.603 additions are definitions only) | **exactly 6,099,717 / 893,658 / depth 30, no error — twice** (after the resume-state defs; again after `NeverStuckShortRestA` + the `CanFixAloneA` refinement) | complete, 50–80 s |
| `LocalMix3.cfg` / `LocalMix3Honest.cfg` / `LocalMix3Repair.cfg` | the three 13.6 carriers | as recorded by the model ticket: honest leg **complete** (~45 min) green; both byzantine/repair carriers bounded + sim green, complete search measured intractable | cited (tickets/complete/13.6-…-model.md) |

### Witness and probe runs (scratch cfgs; "VIOLATED" is the intended outcome unless marked)

| Scratch config | Shows | Outcome |
|---|---|---|
| `scratch-LocalMix3HonestFbContain` | **the permanent late-message short at the fallback rest, honest carrier** | VIOLATED, BFS 2 s (69 k gen / 20 k distinct), 11-state trace |
| `scratch-LocalMix3HonestRestShort` | same loss through `NeverStuckShortRestA` (coincides with containment on the honest carrier) | VIOLATED, BFS 2 s, 89 k / 25 k |
| `scratch-LocalMix4HonestFbContain` | the same permanent short one relay longer | VIOLATED, BFS ~1 min (10.46 M / 2.31 M), 15-state trace |
| `scratch-LocalMix3HonestStuckShort` | the in-flight transient (one-step test, honest carrier) | VIOLATED, BFS 2 s, 10-state trace |
| `scratch-LocalMix3StuckShort` | one-step test, byzantine carrier (victim holds proof, wave-order artifact) | VIOLATED, BFS ~35 s (3.32 M / 0.93 M), 12-state trace |
| `scratch-LocalMix4StuckShort` | one-step test at 4 parties | VIOLATED, BFS ~2.5 min (22.37 M / 5.81 M), 13-state trace |
| `scratch-LocalMix3RestShort` | byzantine rest-short with the double NOT yet in honest hands | VIOLATED, BFS ~70 s (12.4 M / 3.19 M), 13-state trace |
| `scratch-LocalMix4RestShort` | same at 4 parties; also the promise-double-licenses-nothing observation | BFS cut 300 s (depth 13, 32.3 M / 8.36 M) then VIOLATED by simulation (1.4 k states), 37-state trace |
| `scratch-LocalMix3FbContain` | fallback containment violated on the byzantine carrier, free schedules (short inside ByzNbhd) | VIOLATED, BFS 50 s (9.74 M / 2.62 M), 13-state trace |
| `scratch-LocalMix3SilentShort` | who ends short around the (crashable) relay: receive released, give ratified — adjacent (C3/C4) | VIOLATED (`ProbeNoStrandL`), BFS 4 s, 11-state trace |
| `scratch-LocalMix3Race` | the C11 race: released first, edge ratified after, value stays none | VIOLATED, BFS 56 s (10.78 M / 2.84 M), 13-state trace |
| `scratch-LocalMix3Refuser` | C9: live refuser = outage at the fallback deadline | VIOLATED, BFS 1 s, 3-state trace |
| `scratch-LocalMix3BothFaces` | an honest party holds the payee's double vote | VIOLATED, BFS 1 s |
| `scratch-LocalMix3FullRecov` / `scratch-LocalRingMix4FullRecov` | the full recovery rest is reachable (route / ring) | VIOLATED, BFS 1 s / ~90 s (13.23 M / 3.51 M) |
| `scratch-LocalMix3RevOnReleased` / `scratch-LocalMix4RevAfterRel` / `scratch-LocalRingMix4RevOnReleased` | reverse and release share one tally (both orders, route and ring) — value reads none once | VIOLATED, BFS 4 s / 8 s (0.75 M / 0.23 M) / ~70 s (8.31 M / 2.21 M) |
| `scratch-LocalMix3RelWave` | two releases, no wave order (honest carrier) | VIOLATED, BFS 1 s, 3-state trace |
| `scratch-LocalMix3RelayGain` | the withholding relay's +1 is real and walk-away-sized | VIOLATED, BFS 6 s (0.34 M / 95 k), 11-state trace |
| `scratch-LocalMix3Clean` / `scratch-LocalMix4Clean` / `scratch-LocalMix5Clean` / `scratch-LocalRingMix4Clean` / `scratch-LocalMixTimelyClean` | the clean all-committed ending is reachable in every carrier | VIOLATED — BFS 2 s at 3 parties; simulation at 4 (45 k states; the BFS attempt is the intractability datum: 13 min, depth 14, 137 M gen / 33.4 M distinct, no hit), 5 (744 k states), ring (30 k states), timely (54 k states) |
| `scratch-LocalMixTimelyRel` | a release is reachable inside the duty space (non-vacuity of the timely green) | VIOLATED, BFS 1 s |

### Model statements added by this study (`Local.tla` § 13.603)

- `FallbackContainmentA` — `CarriedContainmentA`'s claim re-conditioned on the fallback rest (`AllDealtL` +
  recovery quiet, no carried-wave conditioner): no live honest party except the payee short at rest.
  **Violated over free schedules (both carriers), green on the timely duties** — the regime split of the
  release study (13.48972), re-measured with recovery armed.
- `CanFixAloneA(n)` — the audit's fix-alone standard over this machinery: ratify a pending unreleased receive
  from held commit proof, or reverse a value-live give with held double-sign proof where n can run the wave
  itself (every unreversed wave-predecessor tally has n as an endpoint). The strict one-step wave reading was
  measured artifact-prone (see Caveats).
- `NeverStuckShortMixA` — the one-step audit shape; **kept as a statement, demoted from every holding set**
  (in-flight transient).
- `NeverStuckShortRestA` — the rest form; the kept-assumptions green and the honest headline witness.
- `ProbeNoReverseOnReleasedL` — the cross-subsystem interleaving witness (deliberately false).

### Audit re-check (13.6335) — the headline with the two omitted design pieces armed

The R-final headline above was measured with the 13.6 model layer as it stood, which left out two pieces of
the leading settlement candidate: **(a)** a receiver whose own give-tally is already committed-clean answers
with the commit and never releases its receive (`../docs/lift-rules.md` § The leading candidate, "expects:
not my give committed"); **(b)** a recorded or reversed chit shows its partner the signatures behind it — the
audit's `Carry` (`audit/AuditRecovery.tla` `Record`/`Reverse` `Show`) — so a ratification delivers the
deciding commit signatures to both tally endpoints in the SAME step, instead of only by later gossip.
13.6335 arms both as overridable switches (`GiveCommittedBlocksRelease`, `ChitCarriesProof`, default FALSE;
`Local.tla` § 13.6335) and re-takes the audit of the headline. Byte identity with both off is the regression,
checked on two complete legs: `LocalDirectOff` (6,099,717 / 893,658 / depth 30, releases on) and
`scratch-LocalMix3NoRelFinal` (45,566,435 / 4,977,717 / depth 33, over the mix module `LocalMix3.tla` with
recovery armed) — both exact. The re-check runs over the HONEST and TIMELY carriers only; every
byzantine-carrier verdict stays as the R-final study recorded it.

**The headline is CONFIRMED, not withdrawn — but its mechanism is corrected.** The original 11-state witness
released B's receive `{A,B}` through the SEEK arm (`OwnGivesDoneL` counts B's committed give `{B,C}` as
"done" while B holds no commit proof). With `GiveCommittedBlocksRelease` armed that trace is GONE — B cannot
release anything while its own give is committed-clean (`HasOrigL`). The permanent short SURVIVES both
switches, now through the DEADLINE arm (3-party `scratch-LocalMix3HonestFbContainCarry` and `...RestShortCarry`,
both VIOLATED, 13-state traces at depth 13; 4-party `scratch-LocalMix4HonestFbContainCarry`, VIOLATED,
17-state trace at depth 17):

- *The residual loss (13 states, honest 3-party carrier, free schedule).* Everyone promises; the promises
  gossip. Payee C votes commit but its vote stays in the network. The clock reaches
  `ReleaseTimeL({A,B}) = Expire + Grace + 1*Step = 2`; relay B, whose own give `{B,C}` is still PENDING (so
  `GiveCommittedBlocksRelease` permits the release) and holding no commit proof, signs the release on its
  receive `{A,B}` at that per-position deadline. ONLY THEN does C ratify `{B,C}` — and `ChitCarriesProof` now
  hands B the deciding commit proof in that same step. But B's receive is already released, and under the
  final ranking a held commit proof licenses nothing on a released tally (`NoReassertL`). B gave one unit,
  received none: short, permanent. At 4 parties the same shape (17 states) shorts relay C — both relays
  release at their per-position deadlines while their gives are pending, then payee D ratifies late.

The assumption the residual breaks is **delivery timeliness toward the payer**: the payee's commit reaches
the relay AFTER the relay's own per-position release deadline. The two omitted pieces did NOT create the
headline — they masked WHICH arm fires (deadline, not seek) and added a spurious one-step transient (below).
A late message alone still shorts an honest relay permanently under R-final, exactly the original claim ("one
message slower than one signature"), on free schedules.

**The in-flight transient was an artifact of gossip-only proof, and the carry abolishes it.** The R-final
Caveats demote the one-step `NeverStuckShortMixA` as unusable "timely or not" because the instant the payee
ratifies its receive the relay one step toward the payer is short with its commit proof one `DeliverL` away —
the very state the audit model never shows (its `Carry` delivers the proof to the tally partner atomically at
`Record`; the audit's own `nocarry4` run is violated for exactly this reason). With `ChitCarriesProof` this
model carries the proof the audit's way: the relay holds the deciding commit the instant its give commits, so
if its own receive is still pending it ratifies that itself (`CanFixAloneA` true) and is never
short-without-recourse for even one step. `scratch-LocalMix3HonestStuckShortCarry` still VIOLATES
`NeverStuckShortMixA`, but its shortest witness is now the depth-13 deadline-arm LOSS at a rest (`{A,B}`
released, `{B,C}` committed) — the original transient witness was 10 states, so BFS (shortest-first) finding
depth 13 means the ≤10-state transient is GONE. The one-step test and the rest test now COINCIDE on the
honest free-schedule carrier (both land on the deadline-arm loss), reconciling this model with the audit's
`Carry`.

**On the timely leg the residual vanishes and the one-step test closes.** `scratch-LocalMixTimelyCarry`
(three-duty wrapper, Delay 1 < Step 2, both switches) holds the whole R-final timely holding set
(`FallbackContainmentA`, `NeverStuckShortRestA`) AND the one-step `NeverStuckShortMixA` as a POSITIVE
invariant — bounded depth 17 (21.9 M gen / 5.85 M distinct) + simulation (21.3 k traces / 2.64 M states, no
violation). Delivery beats every deadline, so no relay releases before the commit arrives, and the carry
closes the transient that 13.603 could only demote. This is the stronger reading of the kept-assumptions
green: with the two design pieces armed, the audit-shaped one-step stuck-short test — not only its rest form
`NeverStuckShortRestA` — is a usable positive invariant under the duties.

**Step 3 — the payee racing itself (R-repair, kept duties).** 13.606 found `NoReassertL` violated on the
timely R-repair leg (`LocalMixTimelyRepair`): the payee releases its OWN receive early (duty-legal — a payee
gives on no tally, so "own gives done" is vacuous), votes commit, finalizes, reasserts. The re-check confirms
the two DESIGN pieces do NOT close that window — `scratch-LocalMixTimelyRepairCarry`
(`GiveCommittedBlocksRelease` + `ChitCarriesProof`) still VIOLATES `NoReassertL` in 15 states by the same
payee self-release (the give-block is vacuous for a payee, and the carry does not gate releases). Arming the
third switch `PayeeNeverReleases` (the payee settles its own receive only by its vote, never by a release)
CLOSES it: `scratch-LocalMixTimelyRepairPayee` (all three switches) holds the entire `LocalMixTimelyRepair`
holding set — `NoReassertL`, `ProbeNoStrandL`, `FallbackContainmentA`, `NeverStuckShortRestA` — as far as
searched (bounded depth 17, 21.4 M gen / 6.47 M distinct, past the depth-15 where 13.606's violation appears;
simulation 38.1 k traces / 4.89 M states, no violation). So the payee's own release-then-vote is the whole of
13.606's timely reassert window, and barring the payee from releasing its receive closes it. A candidate
rule, reported, not decided — the developer owns the final-vs-repair choice (`../docs/lift-rules.md` § Open).

**What the re-check changes, in one line each.** The headline loss is real and permanent under R-final (not an
artifact of the omissions), but it fires through the deadline arm, not the seek arm. The one-step stuck-short
test's "fires everywhere" verdict was a gossip-only artifact: the audit's `Carry`, armed here, closes it, and
on the timely leg it becomes a usable positive invariant. Barring the payee's self-release closes 13.606's
timely R-repair reassert window. Rows in `runs.md`; the two amended R-final rows above carry `(amended by
13.6335)`.

<!-- 13.606 R-REPAIR SECTION — the R-repair study appends here: the same questions under
     LateRanking = "repair", and the final-vs-repair comparison table. Do not write above this marker
     from that ticket; do not edit the R-final sections above. -->

# The leading mix under the repair ranking (13.606) — and final vs repair

**Question.** The same armed mix, same carriers, same four questions — with the one rank flipped:
`LateRanking = "repair"` lets a late commit proof outrank an earlier release (`ReassertCommitL`: the receiver of
a released tally that later holds the deciding commit proof signs a *reassert* chit, reviving the original lift
chit). Then compare against the R-final study above, question by question. The developer owns the
final-vs-repair decision (`../docs/lift-rules.md` § Open); this section reports the measured tradeoff and picks
nothing.

**Setup deltas from R-final.** Same modules and carriers; every repair config swaps in
`LateRanking <- "repair"`, `TypeInvariantL2`/`ConvergesL2` (reassert chits exist), the reassert laws
(`ReassertByReceiverL`, `ReassertOnCommitL`, `ReleasedDeadUnlessReassertL`), and — where the plain antecedent
contains the mid-repair transient — the split rest laws (`ContainmentNoReassertA` + `MixHealedEvenA`;
`RingEvenNoReassertA` + `MixHealedEvenA` on the ring). The timely leg runs `TSpecR` (TNext + `ReassertCommitL`
— leaving the action out would close the reassert window by construction). The 3-party honest repair carrier is
this study's **complete search**: 45,082,221 distinct states, depth 35, no error (13 × 9-min checkpointed
chunks, ~117 min — the R-final honest complete was ~45 min at 893 k × … — the repair space is an order larger
because released tallies stay live). The `NoRel` identity pair and `LocalDirectOff` are also complete; every
byzantine / 4-party / 5-party / ring / timely green is a bounded time-cut + simulation (see Caveats).

**Results.**

| Claim tested (plain words) | Result | How searched | Configs |
|---|---|---|---|
| The R-final headline loss is REPAIRED: the released-then-committed tally revives with no cheat and no crash — payee releases its receive before voting, votes commit, finalizes, reasserts | witness found (12 states, 3 s) | witness (BFS) | scratch-LocalMix3HonestReassert |
| The healed rest (release + genuine reassert, everyone even) is reachable; `MixHealedEvenA` non-vacuous | witness found (depth 14) | witness (BFS) | scratch-LocalMix3HonestHealedRest |
| Full repair holding set on the honest 3-party carrier (incl. `MixHealedEvenA`, `ContainmentNoReassertA`, `FinalValueStableL`, `ConvergesMixL`, `RecovInertL`) | holds | **complete** (45,082,221 distinct, depth 35) | LocalMix3HonestRepair |
| The repair closes the PERMANENT loss, not the in-flight window: at a rest the victim can still be short with its fixing proof in transit (`CanFixAloneRepairL` false — proof not yet HELD) | **fails — expected** (11 states, 2 s, honest carrier) | witness (BFS) | scratch-LocalMix3HonestRepairRestShort |
| The same unfixable rest-short on the BYZANTINE carrier (victim backed by no proof at all) | **witness NOT found as far as searched** — BFS to depth 14 (88.6 M gen / 21.2 M distinct, 2 × 9 min) + 315 k sim traces. Reading: the R-final byzantine rest-short victim ratified its give FROM the genuine commit proof, so under repair that very state is fixable; a repair-unfixable byzantine rest, if reachable, sits deeper | bounded + simulation (absence, not proof) | scratch-LocalMix3RepairRestShort |
| Byzantine carrier, silent-relay, withholding-relay, collusion legs keep their repair holding sets | holds | bounded + simulation | LocalMix3Repair, LocalMix3SilentRepair, LocalMix3RelayHideRepair, LocalMix3ColludeRepair |
| Collusion leg: the ranking is structurally INERT (no honest receiver → no release → no reassert), so final and repair coincide there | holds (`NoReassertL` POSITIVE) | bounded + simulation | LocalMix3ColludeRepair |
| 4-party route (byzantine and honest), 5-party, ring: repair holding sets | holds as far as searched | bounded (4-party: 2 × 9 min checkpointed, **exhaustive deferred**) + simulation | LocalMix4Repair, LocalMix4HonestRepair, LocalMix5Repair, LocalRingMix4Repair |
| **Kept duties (timely leg): the reassert window NEVER opens** — the build-phase expectation | **fails — the headline surprise.** `NoReassertL` violated in 15 states: the payee releases its receive EARLY (duty-legal — a payee has no gives, so the fallback lets it release immediately), then votes commit, finalizes, reasserts its own release. The duties close the *delivery* race, not the payee's own release-then-vote order (the C11 race shape, now value-flipping) | witness (BFS + sim) | LocalMixTimelyRepair |
| Kept duties: the rest laws survive (as they did under R-final) | **fails** — the mid-repair chain reaches genuine duty-space RESTS: all receivers released early, one reassert fires, the giver of the reasserted tally sits short at an all-dealt rest with its own fixing proof still in flight (`FallbackContainmentA` sim 41 states; `NeverStuckShortRestA` sim 33 states; `ProbeNoStrandL` BFS 16 states — its "no proof can ever revive" premise is R-final prose; under repair it catches the transient) | witness (BFS / simulation) | LocalMixTimelyRepair → scratch-LocalMixTimelyRepairRest |
| Kept duties: everything else (type/converge/unit-range/atomicity/ledger/exclusivity/reassert laws, `FinalValueStableL`) | holds | bounded (depth 16) + simulation | scratch-LocalMixTimelyRepairRest |
| H1 overlift: depth `BoundL + 1` reachable with NO cheat — release frees the room, the giver's partner reuses it, the late commit reasserts and stacks | **fails — expected** (witness, honest carrier); bearer = the honest GIVER of the reasserted tally | witness (BFS) | scratch-LocalMix3OverliftHonest |
| H1 ceiling: `ReservedL <= BoundL + 1` everywhere (byzantine carrier, lift2 armed) | holds | bounded + simulation | scratch-LocalMix3OverliftCeiling |
| Honest carrier: the ONLY road past `BoundL` is the reassert (raw shape + ceiling) | holds | bounded (depth 18) + simulation | scratch-LocalMix3OverliftShapeHonest |
| Byzantine carrier: a SECOND real road past `BoundL` exists with no reassert — the **void-recommit** (the `Exposure1L` NOTE's prediction): B finalizes VOID off the cheat's no-commit face, lift2 promises against the void edge (reads 0), the withheld commit face arrives, `RefinalizeL` flips void→commit and re-lands the orig | **fails — expected** (13 states, ~2 min; recov never set, so the recovery-weighted metric confirms it is REAL value) | witness (BFS) | scratch-LocalMix3OverliftRecov, scratch-LocalMix3OverliftShapeRecov |
| Byzantine carrier, RAW reservation metric: a third break that is an ACCOUNTING ARTIFACT, not value — recovery attached (`recov` set), `Exposure1L`'s promised-giver branch reads 0 (`~recov`), lift2 reuses the room, the orig re-lands via the `RuleEffectL` branch which does NOT read `recov`; the re-landed orig is value-dead (`ContributionA`'s `~recov` zeroes it) | witness found (12 states) | witness (BFS) | scratch-LocalMix3Overlift |
| Cross-licence rank: one tally carrying BOTH a reassert chit and a recovery chit — the reverse outranks, `BalA` gives none | witness found (15 states, 2 × 9 min) | witness (BFS) | scratch-LocalMix3ReverseBeatsReassert |
| The cheat's timed revive (withhold the commit, let the release land, surface late) | witness (model ticket, ~7 min — cited, not re-run) | witness (BFS) | scratch-LocalMix3CommitReassert |
| Ranking identity where no release exists: `ReleaseEnabled` off, final vs repair — byte-identical complete state spaces | holds — **exactly 45,566,435 generated / 4,977,717 distinct / depth 33, both halves** | complete (~5 min each) | scratch-LocalMix3NoRelFinal, scratch-LocalMix3NoRelRepair |
| Switched off, the pre-existing model is byte-identical (session regression) | holds — exactly 6,099,717 / 893,658 / depth 30 | complete (~80 s) | LocalDirectOff |

**How it heals — and what it costs (traces).**

- *The repair of the headline (12 states, honest carrier, free schedule).* Payee C releases its receive `{B,C}`
  before voting (the C11 race opening), later votes commit, `FinalizeL(C)` lands the deciding proof,
  `ReassertCommitL(C)` revives the chit. The R-final permanent short cannot persist to any quiet ending:
  `MixHealedEvenA` holds in the complete honest search, and the healed rest is witnessed. The silent partner's
  C4 outage loss stays — a crashed receiver can never sign its own reassert (`LocalMix3SilentRepair` green is
  containment, not repair, for the crashed).
- *What the repair does NOT close (11 states, honest carrier).* C ratifies `{B,C}` (B's give live), B releases
  its receive `{A,B}`, C's commit vote still in the network: B is short at a rest and `CanFixAloneRepairL(B)`
  is FALSE — B does not yet HOLD the proof that will fix it. Under R-final the same rest held the victim with
  proof IN HAND and still unfixable; under R-repair the rest is one delivery from self-repair. The repair
  converts a permanent loss into an in-flight window — it does not abolish the window.
- *The window opens inside the duty space (15 states, timely leg).* All four parties keep every duty. Payee D
  signs the release on its own receive `{C,D}` at state 8 — before voting, which no duty forbids (a payee has
  no gives, so "own gives done" is vacuously true and the fallback permits immediate release). D then votes
  commit, finalizes, reasserts. `NoReassertL` is violated: the final-vs-repair choice is NOT invisible under
  the kept assumptions. The duties bound the *delivery* race; they say nothing about the payee racing itself.
- *The mid-repair chain reaches duty-space rests (41-state sim trace).* All three receivers release early
  (duty-legal), D's reassert revives C's give — now C sits at an all-dealt rest, give live, receive released,
  D's commit proof visibly in flight toward it. `FallbackContainmentA` and `NeverStuckShortRestA` both fire.
  Each reassert hands the shortfall one tally up the route until the proof lands there too; in duty space every
  delivery is deadline-forced, so the chain closes — but the per-state rest laws, the R-final study's "meaningful
  test", do not survive the repair even under kept assumptions. The repair trades permanent-loss-freedom for
  transient rest-shortness everywhere, duty space included.
- *The overlift, who bears it, and the three roads.* (1) **Reassert stack** (honest, no cheat, 13 states):
  `SignRelease(C)` frees `{B,C}`, `Promise2L(B)` reuses the room, C's late commit + reassert stacks —
  `ReservedL = BoundL + 1`, borne by the honest GIVER of the reasserted tally (B — the party that trusted the
  release and re-lent the freed capacity). (2) **Void-recommit** (byzantine payee only, 13 states): the cheat's
  no-commit face voids the edge, lift2 promises against the void (reads 0), the withheld commit face arrives and
  `RefinalizeL` flips void→commit, re-landing the orig with NO reassert chit — the recovery-weighted shape law
  (`OverliftShapeRecovL`) confirms this is real value, exactly the `Exposure1L` NOTE's predicted second road,
  now witnessed. (3) **The accounting artifact** (byzantine, 12 states): with recovery attached, the raw
  `ReservedL` counts a value-dead re-landed orig (the `RuleEffectL` branch of `Exposure1L` does not read
  `recov`, while `ContributionA` zeroes the chit) — the giver's VALUE exposure never left `BoundL`. This study
  is the first to arm `lift2` beside the recovery layer, which is why the raw break surfaced only now. Do not
  read raw `ReservedL` as value exposure around recovery; if it is ever used as a real capacity metric, the
  committed-orig branch should discount reversed chits the way `ContributionA` does (one-line recommendation —
  the metric is the developer's call, nothing in `Local.tla` was changed). The ceiling `BoundL + 1` holds on
  every carrier checked, all roads included.

**Finality under R-repair (question 4).**
- A released tally's `none` is NOT final while a commit proof can still arrive: `FinalValueL`'s
  `LateRanking # "repair"` arm withholds finality from exactly the released-then-committable tally.
  `FinalValueStableL` is green in every repair main — including the complete honest search — so what the model
  CALLS final still never changes; the price is paid in how late "final" arrives. The naive reading (released =
  final) is refuted by the model ticket's `scratch-LocalMix3NaiveFinal` (violated at depth 14, 35.2 M gen /
  8.86 M distinct — cited).
- Quantifying the window: on the free-schedule carriers it is unbounded in `Step`s — delivery and voting are not
  clock-gated, so a reassert can land arbitrarily after `TimeLimit`; the provisional period ends only at the
  reassert or at a proof that no commit can exist (payee's no-commit face, or void settled by the payee's own
  vote). Under the kept duties the window is bounded by the duty deadlines (decide by expiry + deliver within
  `Delay`) — but it does OPEN (`NoReassertL` violated), contrary to the build-phase expectation; it is not
  closed by assumption-keeping, only shortened.
- Honest payee, clean run: unchanged from R-final — a ratified tally is final at ratification; nobody waits on
  a wave. The difference is confined to released tallies.

**Lift-model statements this bears on** (ids as `docs/lift-model.md` defines them).
- **A21 (harm repairable).** R-repair restores it for schedule-caused loss — witnessed repair, healed rest
  reachable, complete-search green on the honest carrier. The residue: the in-flight window (short at a rest,
  fix in transit) and the C4 outage loss (a crashed receiver cannot reassert), both adjacent.
- **C3/C4 (harm falls on direct partners).** Held in every repair witness: the overlift's bearer is the giver
  of the reasserted tally itself; the mid-repair short party is the giver one tally upstream of its own released
  receive. Measured to the broken assumption, as under R-final.
- **C5 (no propagation past a direct partner).** The reassert is receiver-signed on the victim's OWN tally —
  4-party and ring repair runs green (bounded); no remote victim in any checked state.
- **C9 (withholding leaves nothing).** Unchanged — the timed revive leaves the receiver-signed reassert chit
  backed by the commit proof (attributable, `ReassertByReceiverL`/`ReassertOnCommitL` green everywhere), but
  the withholding itself still leaves nothing.
- **C11 (clocks need not agree).** Under R-repair the race's ending flips: the word AND the value both read
  commit once the reassert lands — the digest/value divergence of R-final becomes a late value change instead.
  Pick the hazard: R-final's word/value split, or R-repair's provisional value.
- **A20/attributability.** The reassert chit is signed evidence in honest hands; the cheat's gain stays within
  walk-away (`UnitRangeA`, `CoalitionWalkAwayMixL` green in every repair leg).

**Final vs repair (question 5) — one row per question.**

| Question | R-final (`LateRanking = "final"`) | R-repair (`LateRanking = "repair"`) |
|---|---|---|
| **Harm (Q1)** | The late-message short is PERMANENT (witnessed, 11 states); recovery cannot touch it; the victim with proof in hand stays short forever | The loss is repaired (witnessed; complete honest search green); residue = the in-flight window (fix in transit at a rest) + the C4 outage loss. Price: the overlift — the giver whose freed capacity was re-lent carries `BoundL + 1` until the stack unwinds; ceiling checked |
| **Finality (Q4)** | A released `none` is final immediately — every honest rest value is final (which is exactly WHY the loss is permanent) | A released `none` is provisional while a commit proof can exist; unbounded in `Step`s on free schedules, duty-bounded under kept assumptions — but the window opens even there (the payee's own release-then-vote) |
| **Cheats (Q3)** | The withholder's +1 collapses against a live payee; no revive exists | The timed revive exists (withhold, let release land, surface late) — gain still within walk-away; it leaves attributable receiver-signed evidence, the withholding itself still leaves none (C9) |
| **Assumptions broken / adjacency (Q2)** | Loss adjacent to the late/dark strand (C3/C4); kept duties keep every rest clean (timely holding set green incl. rest laws) | Loss (transient) still adjacent — the reassert is receiver-signed on the victim's own tally, no remote victim at 4/5/ring as far as searched; but kept duties NO LONGER keep rests clean — the mid-repair transient reaches duty-space rests |
| **Order-free** | `ConvergesMixL` green everywhere | `ConvergesMixL` green everywhere incl. the complete honest search; the two rankings are byte-identical wherever no tally is both released and committed (`NoRel` pair: 45,566,435 / 4,977,717 / depth 33 both halves; collusion leg structurally inert, `NoReassertL` positive; `LocalDirectOff` exact) — they diverge on exactly the released-then-committed tally |

**Caveats — read before citing a green.**
- **Complete searches:** `LocalMix3HonestRepair` (45,082,221 distinct, depth 35), the `NoRel` pair
  (4,977,717 distinct, depth 33, twice), `LocalDirectOff` (893,658, depth 30). Everything else is a bounded
  time-cut + simulation; bounded counts are timeout snapshots, NOT comparable across configs. **Deferred
  exhaustive:** `LocalMix4Repair` (2 × 9 min checkpointed: depth 13, 11.64 M distinct, queue 8.8 M growing),
  `LocalMix4HonestRepair` (2 × 9 min: depth 17, 11.58 M distinct, queue 7.2 M growing).
- **The byzantine repair rest-short witness was NOT found** (`scratch-LocalMix3RepairRestShort`, header expects
  FALSE): BFS 2 × 9 min to depth 14 (21.2 M distinct) + 315 k sim traces, no violation. Treat the byzantine
  unfixable-rest claim as OPEN — absence here is bounded, and the honest-carrier window witness is the citable
  form of "repair closes the loss, not the window".
- **`LocalMixTimelyRepair.cfg`'s own holding set is partly violated** (`NoReassertL`, `ProbeNoStrandL`,
  `FallbackContainmentA`, `NeverStuckShortRestA` — all witnessed above). The timely greens cited here come from
  `scratch-LocalMixTimelyRepairRest.cfg` (the set minus those four, plus the reassert laws): bounded depth 16
  (10.99 M gen / 3.03 M distinct) + 27 k sim traces.
- **`ProbeNoStrandL`'s comment is R-final prose** ("no late proof can ever revive it"): under repair it catches
  the mid-repair transient, not a loss. Read its repair-leg violation accordingly.
- **`TypeInvariantL2` (reassert-aware) is used by every repair config except the `NoRel` pair** — there the
  tight `TypeInvariantL` holds (no release ⇒ no reassert possible), which is part of the identity argument.
- The simulation legs are random walks (depth 60, ~3 min or cap); "sim green" is absence of a found violation,
  nothing more.
