# Run index

One row per TLC configuration in this folder: what it checks, how it came out, and the findings file that
explains it. "complete" = every reachable state explored; "bounded" = a breadth-first search stopped at a depth or
time limit; "simulation" = random runs. Neither of the last two is a proof. "witness found" = a probe that exists
to show something can happen, and it did. `(no .cfg)` = named in the findings but not kept in the tree.

Configs that later studies re-ran as regression checks are listed once, under the study that introduced them.

## [refusal-rule](refusal-rule.md)

| Config | Checks | Result | Search | Also used in |
|---|---|---|---|---|
| `SettlementRefusalSplit` | Current rule, promise double-signer: does any honest pair split? | fails — expected (Atomicity, depth 14) | bounded | [recovery](recovery.md) |
| `CurrentHonestRefuse` | Current rule plus honest refusal: what trips? | fails — expected (VoidSafety depth 4; Atomicity depth 14) | bounded |  |
| `CorrectedRefusalSplit` | Corrected rule on the splitting case: no split, no vote-less void | holds | complete | [voting-rules](voting-rules.md), [commit-wins](commit-wins.md) |
| `CorrectedHonestRefuse` | Corrected rule plus honest refusal, promise double-signer | holds (exhaustive run deferred) | bounded |  |
| `CorrectedSoleReferee` | Corrected rule, one off-route referee is the only voter | holds | bounded | [voting-rules](voting-rules.md) |
| `CorrectedMixedVoters` | Corrected rule, one participant plus one referee vote; 1–1 stalls | holds | bounded | [voting-rules](voting-rules.md) |
| `CorrectedThreeReferees` | Corrected rule, three referee voters, symmetry reduction | holds | bounded |  |
| `(CorrectedThreeReferees, no-symmetry variant)` | Same model without SYMMETRY, to compare verdict and state counts | (no .cfg) | bounded |  |
| `CorrectedN4` | Corrected rule on four-party ring, four voters | holds | bounded | [voting-rules](voting-rules.md) |
| `CorrectedCrash` | Corrected rule, B may crash anytime, deadline voting live | holds | bounded |  |
| `CorrectedLoss` | Corrected rule, any message may drop, deadline voting live | holds | bounded |  |
| `(scratch: CorrectedLoss with Byzantine = {C})` | Message loss plus promise double-signer never flips a settled decision | (no .cfg) | simulation |  |
| `(scratch Probe* cfgs for the six sweep configs)` | Commit, void, stall, crash states really reachable (vacuity checks) | (no .cfg) | simulation |  |

## [voting-rules](voting-rules.md)

| Config | Checks | Result | Search | Also used in |
|---|---|---|---|---|
| `CorrectedVoteEquiv` | Strict majority 2-of-3, one voter double-signs its vote: split? | fails — expected (Atomicity) | simulation | [commit-wins](commit-wins.md), [recovery](recovery.md) |
| `CorrectedAsymmetric` | Commit needs 3 of 3, void 2 of 3, one vote double-signer | holds; stalemate witness found | bounded + simulation |  |
| `CorrectedSubMajority` | 2-of-4 for each side, no vote double-signing: split? | fails — expected (Atomicity, EdgeAtomicity) | simulation |  |
| `CorrectedSoleRefereeEquiv` | Lone referee voter double-signs its vote: split? | fails — expected (Atomicity, EdgeAtomicity) | simulation |  |
| `(scratch probes on CorrectedAsymmetric)` | Commit, void and stalemate states reachable | (no .cfg) | simulation |  |
| `(scratch all-honest 3/2 variant, Voters = {A,B,R})` | Stalemate with every voter honest | (no .cfg) | simulation |  |

## [containment](containment.md)

| Config | Checks | Result | Search | Also used in |
|---|---|---|---|---|
| `ContainN5Promise` | Five-ring, promise double-signer: harm stays with C and its partners | holds | bounded |  |
| `ContainN5Equiv` | Five-ring, one vote double-signer, 3/3: split reaches remote parties? | fails — expected (Atomicity, Containment, EdgeContainment) | simulation | [commit-wins](commit-wins.md), [recovery](recovery.md) |
| `ContainN5Tolerant` | Five-ring, one vote double-signer, hardened 4/3: containment restored? | holds; stalemate witness found | bounded |  |
| `(scratch ContainN5Equiv, Containment only)` | Remote party A settles opposite to C's partner | (no .cfg) | simulation |  |
| `(scratch ContainN5Equiv, EdgeContainment only)` | Remote tally E–A settles both ways | (no .cfg) | simulation |  |
| `(scratch ProbeRemoteCommit / ProbeRemoteVoid, all three configs)` | Remote parties A and E really settle commit and void | (no .cfg) | simulation |  |
| `(scratch ProbeStalemate on ContainN5Tolerant)` | Honest stalemate reachable under hardened rule | (no .cfg) | simulation |  |

## [liveness](liveness.md)

| Config | Checks | Result | Search | Also used in |
|---|---|---|---|---|
| `LiveResolve` | Three-ring, all honest, 2-of-3, no deadline: everyone eventually settles | holds | complete | [commit-wins](commit-wins.md) |
| `LiveResolveRace` | Two-ring, all honest, 2-commit/1-void, live deadline race: everyone settles | holds | complete |  |
| `LiveBreakSilent` | Two-ring, unanimity, B silent voter: lift stuck forever (witness) | fails — expected (Resolves) | complete |  |
| `LiveStalemate` | Two-ring, all honest, unanimity, live deadline: honest stalemate forever (witness) | fails — expected (Resolves) | complete |  |
| `(scratch ProbeNoAllCommit on LiveResolve)` | All-commit outcome really reached | (no .cfg) | not stated |  |
| `(probes ProbeNoVoteSplit / ProbeNoCommit / ProbeNoVoid on LiveResolveRace)` | Votes really split; commit and void both settle | (no .cfg) | not stated |  |

## [delivery](delivery.md)

| Config | Checks | Result | Search | Also used in |
|---|---|---|---|---|
| `DeliverSilentNoHelp` | No help: silent `C` strands remote `D`, who stays pending; no split | holds | complete |  |
| `DeliverSilentReferee` | Stranded `D` can pull the outcome from a referee; no split | holds | bounded + simulation |  |
| `DeliverSilentContact` | Stranded `D` can pull the outcome from a contact point; no split | holds | bounded + simulation |  |

## [linear-lifts](linear-lifts.md)

| Config | Checks | Result | Search | Also used in |
|---|---|---|---|---|
| `LinearBasic` | Payment route, double-signing payee, corrected rule: no split, six invariants | holds | bounded + simulation |  |
| `LinearSilent` | Silent relay strands payer, who stays pending; no split | holds | complete |  |

## [trusted-referees](trusted-referees.md)

| Config | Checks | Result | Search | Also used in |
|---|---|---|---|---|
| `RefereeTwoByz` | One honest referee, two double-signing participants, loss, live deadline: no split | holds | bounded + simulation |  |
| `RefereeTwoByzN4` | One honest referee, two honest of four participants never split | holds | bounded + simulation |  |
| `LinearReferee` | One honest referee on a payment route, double-signing payee: no split | holds | bounded + simulation |  |
| `LiveReferee` | One honest referee, all honest: lift always finishes (commit) | holds | complete |  |
| `LiveRefereeNoPromise` | Non-promising participant: honest one always finishes to void on referee's deadline vote | holds | complete |  |
| `RefereeSilent` | Referee silent before voting stalls all forever; after voting, relay reaches all | holds | complete |  |
| `TwoRefUnanimity` | Two referees (2,2), honest refusal race: no split, 1–1 stall reachable | holds | bounded + simulation |  |
| `TwoRefWeakDeadline` | Two honest referees (1,1): deadline race splits honest participants | fails — expected | simulation |  |
| `TwoRefAsymEquiv` | Two referees (2,1), one double-signs its vote: participants split | fails — expected | simulation |  |

## [commit-wins](commit-wins.md)

| Config | Checks | Result | Search | Also used in |
|---|---|---|---|---|
| `CommitWinsConverge` | 2-party honest deadline race heals to commit; commit never reverses | holds | complete | [recovery](recovery.md) |
| `CommitWinsVoteEquiv` | triangle, one double-signing voter: commit never reverses; late-reveal flip witnessed | holds (probes witness found) | bounded + simulation |  |
| `CommitWinsContainN5` | 5-ring, one double-signing voter: commit never reverses; flip occurs | holds | bounded + simulation |  |
| `VoidWinsConverge` | mirror rule: same race heals to void; void never reverses | holds | complete |  |
| `CommitWinsCrashHeal` | 2-party, one crashed: living parties' disagreement always clears | holds | complete |  |
| `CommitWinsHonestRefuse` | honest refusal blocks commit; voids have real vote behind them | holds | complete |  |
| `CommitWinsN5Crash` | 5-ring, cheat plus one crash: commit stable; crashed party left short | holds (probes witness found) | bounded + simulation |  |
| `CommitWinsTwoCuts` | 5-ring, two crashes strand honest segment C,D | holds (probes witness found) | bounded + simulation |  |
| `CommitWinsTwoByzVoters` | dishonest voter majority forces either outcome, uniformly | holds (probes witness found) | bounded + simulation |  |
| `CommitWinsSoleRefereeEquiv` | sole double-signing referee: its lone commit decides and heals split | holds (probes witness found) | bounded + simulation |  |
| `CommitWinsMixedVoters` | no flip possible: no split, honest tie still stuck | holds | bounded + simulation |  |
| `CommitWinsAsymmetric` | (3,2) no flip: no split; stalemate stays, equivocator stall heals | holds | bounded + simulation |  |
| `CommitWinsStalemate` | honest unanimity race stalemate still never resolves | fails — expected | complete |  |
| `CommitWinsBreakSilent` | silent voter under unanimity still never resolves | fails — expected | complete |  |
| `CommitWinsLinear` | linear route relay: commit stable; relay's two tallies briefly disagree | holds (convergence argued) | bounded + simulation |  |

## [recovery](recovery.md)

| Config | Checks | Result | Search | Also used in |
|---|---|---|---|---|
| `RecoveryVoteEquiv` | intermediary cheat: nobody honest short after wave; cheat bears −1 | holds | bounded + simulation |  |
| `scratch-ProbeNoRecovery` | probe: a recovery chit attaches (RecoveryVoteEquiv) | witness found | simulation |  |
| `scratch-ProbeNoWave` | probe: two tallies reversed, wave passed on (RecoveryVoteEquiv) | witness found | simulation |  |
| `scratch-ProbeNoFullRecovery` | probe: full recovered state reached (RecoveryVoteEquiv) | witness found | simulation |  |
| `scratch-RecoveryPinned` | recovery switched off: recovery chit never appears | holds | bounded + simulation |  |
| `RecoveryPayer` | payer cheat: nothing reversible, payer pays what it owed | holds | bounded + simulation |  |
| `RecoveryPayee` | payee cheat: full unwind, everyone even, payee forfeits | holds | bounded + simulation |  |
| `scratch-RecoveryPayeeProbe` | probe: full unwind state reached | witness found | simulation |  |
| `RecoveryCircular` | ring member cheat: arc reversed, no honest member short | holds | bounded + simulation |  |
| `scratch-RecoveryCircularProbe` | probe: ring-member recovered state reached | witness found | simulation |  |
| `RecoveryCircularOrig` | ring originator cheat: whole ring unwinds, all at 0 | holds | bounded + simulation |  |
| `scratch-RecoveryCircularOrigProbe` | probe: all four ring tallies reversed | witness found | simulation |  |
| `RecoveryContainN5` | 5-node ring: no honest party, remote included, left short | holds | simulation |  |
| `scratch-RecoveryContainN5Probe` | probe: recovered state reached on 5-node ring | witness found | simulation |  |
| `RecoveryTwoEquiv` | two cheats: payee-most bears; same final ledger either order | holds | bounded + simulation |  |
| `scratch-RecoveryTwoFarProbe` | probe: farther cheat found first, first tally reversed | witness found | simulation |  |
| `scratch-RecoveryTwoJumpProbe` | probe: boundary jumps payee-ward, old reversal kept | witness found | simulation |  |
| `scratch-RecoveryTwoNearProbe` | probe: nearer cheat found first, full wave run | witness found | simulation |  |
| `scratch-RecoveryTwoFullProbe` | probe: both cheats proven and wave fully run | witness found | simulation |  |
| `RecoveryCollude` | payer+voter collusion nets no more than walk-away; honest B unharmed | holds | bounded + simulation |  |
| `RecoveryColludeOff` | same collusion, recovery off: same coalition price | holds | bounded + simulation |  |
| `scratch-RecoveryColludeOrderProbe` | probe: cheat reverses out of wave order | witness found | bounded |  |
| `scratch-RecoveryColludeFullProbe` | probe: full collusion then recovery reached | witness found | simulation |  |
| `RecoveryWithhold` | late reveal: cheat bears −1; remote payee never short | holds | bounded + simulation |  |
| `scratch-RecoveryWithholdCommitProbe` | probe: lift looks committed, no honest party has proof | witness found | simulation |  |
| `scratch-RecoveryWithholdRepairProbe` | probe: reversal lands after full commit | witness found | simulation |  |
| `RecoveryDeadLift` | revived dead lift billed to cheat; value invariants (equiv-any) | holds | bounded + simulation |  |
| `RecoveryDeadLiftSubmaj` | value invariants under equiv-submajority proof | holds | bounded + simulation |  |
| `RecoveryDeadLiftVoidSet` | value invariants under void-set proof | holds | bounded + simulation |  |
| `RecoveryDeadLiftMajority` | voided lift stays void at 3/3 counts | holds | bounded + simulation |  |
| `scratch-RecoveryDeadLiftRevive` | voided lift stays void at 2/2 with one cheat | fails | simulation |  |
| `scratch-RecoveryDeadLiftHonestRevive` | voided lift stays void at 2/2 with no cheat | fails | simulation |  |
| `scratch-RecoveryDeadLiftFlipProbe` | probe: void-locked node about to re-lock commit | witness found | simulation |  |
| `scratch-RecoveryDeadLiftRepairProbe` | probe: revived lift fully repaired | witness found | simulation |  |
| `scratch-RecoveryDeadLiftStrandProbe` | equiv-submajority: proof withdrawn, wave stranded half-run | witness found | simulation |  |
| `scratch-RecoveryDeadLiftMajorityDeadProbe` | probe: three honest no-commit votes reachable at 3/3 | witness found | simulation |  |
| `RecoveryDoubleReverse` | double reversal and late commit change no balance | holds | bounded + simulation |  |
| `scratch-RecoveryDoubleReverseTwoProbe` | probe: two holders reverse the same tally | witness found | simulation |  |
| `scratch-RecoveryDoubleReverseLateOrigProbe` | probe: commit lands after reversal | witness found | simulation |  |
| `scratch-RecoveryDoubleReverseParityProbe` | probe: "each reversal flips" semantics would diverge | witness found | simulation |  |
| `scratch-RecoveryDoubleReverseLastWinsProbe` | probe: "newest chit wins" semantics would diverge | witness found | simulation |  |
| `RecoveryReferee` | referee cheat: nominator bears −1, all others whole | holds | bounded + simulation |  |
| `scratch-RecoveryRefereeShort` | referee cheat: no honest party short after recovery | fails — expected | simulation |  |
| `scratch-RecoveryRefereeProbe` | probe: referee recovered state reached | witness found | simulation |  |
| `scratch-RecoverySoundUndo` | equiv-any: one double vote licenses undoing an honestly-committed lift | witness found | simulation |  |

## [payee-decides](payee-decides.md)

| Config | Checks | Result | Search | Also used in |
|---|---|---|---|---|
| `PayeeHonestCommit` | honest sole payee: no split, no no-commit vote, clock never fires | holds | bounded + simulation |  |
| `scratch-PayeeHonestCommitProbe` | probe: a commit really locks | witness found | bounded |  |
| `LivePayeeResolve` | 3-party: honest payee drives everyone to commit | holds | complete |  |
| `PayeeHonestRefuse` | refusal stalls, never splits; payee may void | holds | bounded + simulation |  |
| `scratch-PayeeHonestRefuseProbe` | probe: refusal branch really settles void | witness found | bounded |  |
| `PayeeEquiv` | double-signing payee: full unwind, payee forfeits, no honest short | holds | bounded + simulation |  |
| `scratch-PayeeEquivProbe` | probe: full-unwind state really reached | witness found | simulation |  |
| `PayeeSilent` | silent payee: nothing ever locks | holds | bounded + simulation |  |
| `LivePayeeSilent` | 3-party: silent payee, lift never resolves | fails — expected | complete |  |
| `PayeeReferee` | honest timekeeper: receipt pays all, expired unwinds, only payee loses | holds | bounded + simulation | [silence](silence.md) |
| `scratch-PayeeRefereeReceiptProbe` | probe: a receipt really gets signed | witness found | bounded |  |
| `scratch-PayeeRefereeExpiredProbe` | probe: an expired really gets signed | witness found | bounded |  |
| `scratch-PayeeRefereeReversalProbe` | probe: a reversal via expired really happens | witness found | bounded |  |
| `scratch-PayeeRefereeFullUnwindProbe` | probe: full expired unwind reached | witness found | simulation |  |
| `scratch-PayeeRefereeReceiptPaidProbe` | probe: receipt branch fully-paid end state reached | witness found | simulation |  |
| `scratch-PayeeRefereePinned` | regression: base actions leave reversal and referee state untouched | holds | bounded | [silence](silence.md) |
| `PayeeRefereeAbuse` | bogus expired: harm stays with payee, others untouched | holds | bounded + simulation | [silence](silence.md) |
| `scratch-PayeeRefereeAttackProbe` | bogus expired strips payee of committed payment | fails — expected | simulation |  |
| `scratch-PayeeRefereeEarlyForfeitProbe` | same attack before deadline, unreachable by honest referee | fails — expected | simulation |  |
| `PayeeRefereeBoth` | referee signs receipt and expired at once: no reversal licensed | holds | bounded + simulation | [silence](silence.md) |
| `scratch-PayeeRefereeBothProbe` | probe: both-signed state reachable | witness found | bounded |  |
| `scratch-PayeeRefereeBothPaidProbe` | probe: double-signed lift still pays everyone | witness found | simulation |  |
| `PayeeRefereeColludePayer` | referee+payer collusion ends at walk-away balances | holds | bounded + simulation | [silence](silence.md) |
| `PayeeRefereeSilent` | byzantine-silent referee: no signatures, no value lost | holds | bounded + simulation | [silence](silence.md) |
| `scratch-PayeeRefereeBothOrder` | expired then receipt: late receipt undoes no reversal | holds | bounded | [silence](silence.md) |
| `scratch-PayeeRefereeLateReceiptProbe` | probe: receipt lands on part-reversed route | witness found | bounded |  |
| `scratch-PayeeRefereeFrozenShortProbe` | frozen wave leaves honest relay short for good | fails | simulation |  |
| `scratch-PayeeRefereeOrderFreeHonest` | 13.61: order-free reverse is a no-op for an honest referee | holds | bounded + simulation |  |
| `PayeeRefereeOrderFree` | 13.61: order-free unwind (reverse = expired alone) never freezes; coalition nets 0 | holds | bounded + simulation |  |
| `scratch-PayeeRefereeOrderFreeFrozenProbe` | 13.61: frozen-short state still reachable, now a mid-wave transient | fails — expected | simulation |  |
| `scratch-PayeeRefereeOrderFreeCompletionProbe` | 13.61: order-free unwind finishes the frozen front under a standing receipt | witness found | bounded |  |
| `PayeeRefereeOrderFreeColludePayer` | 13.61: order-free referee+payer collusion ends at walk-away balances | holds | bounded + simulation |  |
| `LivePayeeRefereeSilent` | 3-party: silent referee, lift still resolves | no violation in partial run; complete run deferred | bounded |  |

## [silence](silence.md)

| Config | Checks | Result | Search | Also used in |
|---|---|---|---|---|
| `SilenceConverge` | timeout/late-commit order never changes tally values; payee-decides | holds | bounded |  |
| `SilenceConvergeMajority` | same convergence checks under strict majority | holds | bounded |  |
| `scratch-SilenceTimeoutProbe` | giver can time out with nobody else acting (progress witness) | witness found | bounded |  |
| `scratch-SilenceWaveProbe` | timeout wave moves a hop with only the two givers acting | witness found | bounded |  |
| `scratch-SilenceReassertProbe` | late commit lands on a timed-out tally, value moves | witness found | bounded |  |
| `scratch-SilenceRankingProbe` | "timeout wins" would give a different value: ranking matters | witness found | simulation |  |
| `scratch-SilenceMajorityReassertProbe` | re-assert reachable under strict majority (non-vacuity) | witness found | simulation |  |
| `scratch-SilencePinned` | regression: added ledger leaves base actions unchanged | holds | bounded |  |
| `SilenceStrand` | one permanent silence: one partner short one unit, transiently | holds | bounded |  |
| `SilenceStrandMajority` | one permanent silence, strict majority: same who-is-short shape | holds | bounded |  |
| `SilenceTwoCuts` | two silences: enclosed party short ≤1 unit, harm contained | holds | bounded |  |
| `SilenceTwoCutsMajority` | two silences, strict majority: same who-is-short shape | holds | bounded |  |
| `scratch-SilenceStrandShapeProbe` | stranded one-unit shape is reachable | witness found | simulation |  |
| `scratch-SilenceStrandHealProbe` | short partner ratifies shared tally itself while silence is down | witness found | simulation |  |
| `scratch-SilenceStrandReassertProbe` | timed-out tally re-asserts after its giver is gone for good | witness found | simulation |  |
| `scratch-SilenceStrandMajorityProbe` | stranded shape reachable under strict majority | witness found | simulation |  |
| `scratch-SilenceTwoCutsWitness` | enclosed honest party short one unit permanently | fails — expected | simulation |  |
| `scratch-SilenceTwoCutsMajorityWitness` | same permanent short under strict majority | fails — expected | simulation |  |
| `SilenceOverlift` | only re-assert on reused room exceeds Bound; max Bound+1 | holds | bounded |  |
| `scratch-SilenceOverliftWitness` | withhold-then-reveal pushes honest giver past its credit limit | fails — expected | simulation |  |
| `SilenceOverliftCap` | Cap 1 stops overlift; reused room and returnable chit never coexist | holds | bounded |  |
| `scratch-SilenceOverliftCapLift2` | second lift still reachable under the cap (non-vacuity) | witness found | simulation |  |
| `SilenceOverliftCutoff` | armed re-assertion cut-off: refusal is permanent, holding set carries | holds | bounded |  |
| `scratch-SilenceOverliftCutoffStraddle` | cut-off leaves honest party short with full commit proof | fails — expected | simulation |  |
| `scratch-SilenceOverliftPinned` | regression: added second lift leaves base actions unchanged | holds | bounded |  |
| `PayeeRefereeFrozenFix` | double-sign pair lets honest parties finish frozen unwind; coalition nets 0 | holds | bounded |  |
| `scratch-PayeeRefereeWaveCompletionProbe` | fix finishes a frozen wave under a standing receipt | witness found | bounded |  |
| `scratch-PayeeRefereeFrozenFixShortProbe` | frozen-short state reachable with fix on (expected, not seen) | no violation in ~2.2 M traces | simulation |  |
| `scratch-PayeeRefereeFrozenFixBothIntact` | pair without a started wave completes nothing | holds | bounded |  |
| `scratch-PayeeRefereeFrozenFixHonest` | with honest referee the fix licence is dead code | holds | bounded |  |

## [local-lift](local-lift.md)

| Config | Checks | Result | Search | Also used in |
|---|---|---|---|---|
| `LocalConverge` | L0 all-honest 4-node base: convergence, ledger discipline, release/commit race | holds | bounded + simulation |  |
| `LocalEarlyVoid` | Probe: payee's early void really ends the lift (everyone even) | witness found | simulation |  |
| `scratch-LocalReleaseProbe` | Probe: a two-party release really attaches | witness found | simulation |  |
| `scratch-LocalReleaseWaveProbe` | Probe: releases reach two tallies, each an independent two-party act | witness found | simulation |  |
| `scratch-LocalCommitProbe` | Probe: the lift can commit at all | witness found | simulation |  |
| `scratch-LocalRaceProbe` | Probe: a tally released first, then ratified by a late commit | witness found | simulation |  |
| `scratch-LocalDigestProbe` | Probe: release-blind balance differs from ledger balance (ranking matters) | witness found | simulation |  |
| `scratch-LocalStrandProbe` | L0: honest relay short for good, all honest, no break | fails | simulation |  |
| `scratch-LocalCleanEndProbe` | Probe: clean all-committed, no-release ending is reachable | witness found | simulation |  |
| `scratch-LocalGrace1` | Race still reachable when release window opens at the last instant | witness found | simulation |  |
| `scratch-LocalSeek` | SeekFirst ordering: L0 set holds, releases ordered payee→payer | holds | bounded |  |
| `scratch-LocalSeekReleaseProbe` | Probe: releases still happen under SeekFirst | witness found | simulation |  |
| `scratch-LocalPinned` | Regression: release layer off, every action pins new variable | holds | bounded |  |
| `LocalBreakSilent` | L0 one break (5 nodes, D dark): full holding set | holds | bounded + simulation |  |
| `scratch-LocalDirectShortBS` | L0: direct partner of silent node ends short | fails — expected | simulation |  |
| `scratch-LocalRemoteShortBSW` | L0: party two seats from silence ends short (C5 broken) | fails — expected | simulation |  |
| `LocalBreakSilentWitness` | Steered generator for the remote-short witness (module only) | (no .cfg) | simulation |  |
| `scratch-LocalStuckGiveBS` | L0: receipt surrendered, own give locked behind dark receiver | fails | simulation |  |
| `scratch-LocalSeekBS` | SeekFirst over one break: stuck-give state unreachable | holds | bounded |  |
| `LocalTwoBreaks` | L0 two breaks (B, D dark), honest C isolated: full set | holds | bounded + simulation |  |
| `scratch-LocalIsolatedShortTBW` | L0: isolated C short for good, both partners dark | fails — expected | simulation |  |
| `LocalTwoBreaksWitness` | Steered generator for the isolated-short witness (module only) | (no .cfg) | simulation |  |
| `scratch-LocalIsolatedStuckTB` | L0: isolated C even but its give locked forever | fails | simulation |  |
| `LocalDropAfterRelease` | L0: party that signs and receives a release crashes | holds | bounded + simulation |  |
| `scratch-LocalFreedThenDarkDR` | L0: B freed then dark leaves A's tally unreleasable forever | fails | simulation |  |
| `scratch-LocalSignedThenDarkDR` | L0: B signed then dark; stranding repairable by live C | witness found | simulation |  |
| `LocalCircular` | L0 ring with one crash: full holding set | holds | bounded + simulation |  |
| `scratch-LocalCircularStrand` | L0 ring member short with receive released | fails | simulation |  |
| `LocalDirectOff` | No payee→payer path, B dark: payer never learns commit or void | holds | complete |  |
| `scratch-LocalPayerOutcomeOff` | Probe: with B relaying, payer does learn the outcome | witness found | simulation |  |
| `scratch-LocalFreedStrandedOff` | Channel off: payer freed by release yet never learns outcome | witness found | simulation |  |
| `scratch-LocalLockedStrandedOff` | Channel off: payer stuck on knowledge and credit, nobody can repair | witness found | simulation |  |
| `LocalFallback` | L0 third release behaviour (seek-then-sign, 13.4897): full holding set minus `SeekOrderedL` | holds | bounded + simulation |  |
| `scratch-LocalFallbackReleaseProbe` | Probe: a fallback release fires at all | witness found | simulation |  |
| `scratch-LocalFallbackPrematureProbe` | Probe: the per-tally deadline arm fires (own give still pending) | witness found | simulation |  |
| `scratch-LocalFallbackLateSeekProbe` | Probe: the seek arm fires before the deadline | witness found | simulation |  |
| `scratch-LocalFallbackOff` | Off-mode pin: fallback off, a release exists only after the flat window opens | holds | simulation |  |
| `scratch-LocalFallbackSeekIdentity` | Byte-identity: gate refactor a no-op on the `SeekFirst = TRUE` arm | holds | complete |  |
| `LocalFallbackDelay` | Delivery bound armed (13.48971, Delay 1): full fallback holding set + `StampBackedL` | holds | bounded + simulation |  |
| `scratch-LocalDelayInert` | Probe: the stamp layer really moves | witness found | simulation |  |
| `scratch-LocalDelayDeliver` | Probe: a message really delivers under the bound | witness found | simulation |  |
| `scratch-LocalDelayStall` | Probe: the bound really holds the clock for a pending live-destined message | witness found | simulation |  |
| `scratch-LocalDelayOff` | Off-mode pin: bound off, stamp layer inert over the complete `LocalDirectOff` space | holds | complete |  |
| `scratch-LocalFallbackStrand` | Fallback study (13.48972): deadline-arm strand on free schedules, Step 1 | fails | simulation |  |
| `LocalFallbackWide` | Witness-carrier module, 4 nodes free schedules Step 2 (module only) | (no .cfg) | simulation |  |
| `scratch-LocalFallbackWideStrand` | The same strand at Step 2: wider spacing does not close it | fails — expected | simulation |  |
| `scratch-LocalFallbackSeekShort` | Committed-give seek short: timing-free, at `now = 0`, nothing late anywhere | fails | simulation |  |
| `scratch-LocalFallbackDelayStrand` | The strand with the delivery bound armed | fails — expected | simulation |  |
| `scratch-LocalFallbackDelaySeekShort` | The seek short with the bound armed | fails — expected | simulation |  |
| `scratch-LocalFallbackWideFreedBlind` | Payer's give freed while the route is still undecided | witness found | simulation |  |
| `LocalFallbackTimely` | Timely duty wrapper at Step 2 = Delay + 1: no honest strand (restricted schedules) | holds | bounded (time-cut) + simulation |  |
| `scratch-LocalFallbackTimelyRace` | Step 1 = Delay: the same-tick race strands the racing seat | fails — expected | simulation |  |
| `scratch-LocalFallbackTimelyRel` | Probe: a release still happens under the duties | witness found | simulation |  |
| `scratch-LocalFallbackTimelyClean` | Probe: the clean all-committed ending still reachable under the duties | witness found | simulation |  |
| `LocalFallbackSilent` | One dark relay, free schedules: full holding set | holds | bounded (time-cut) + simulation |  |
| `scratch-LocalFallbackSilentDirect` | Direct-partner short under the fallback | fails — expected | simulation |  |
| `scratch-LocalFallbackSilentRemote` | Remote short, unsteered | no hit in 56 M states (steered witness instead) | simulation |  |
| `LocalFallbackSilentWitness` | Steered generator for the fallback remote short (module only) | (no .cfg) | simulation |  |
| `scratch-LocalFallbackRemoteShortW` | Remote short under the fallback: C5 still broken on free schedules | fails — expected | simulation (steered) |  |
| `scratch-LocalFallbackSilentStuck` | The stuck-give trap survives the fallback (no outcome in hand) | fails | simulation |  |
| `scratch-LocalFallbackSilentTwo` | Two dark (B, D): full holding set | holds | bounded (time-cut) + simulation |  |
| `scratch-LocalFallbackSilentTwoStuck` | Two dark: enclosed party even but locked forever | fails — expected | simulation |  |
| `scratch-LocalFallbackSilentTwoShort` | Two dark short, unsteered | no hit in 31 M states (steered witness instead) | simulation |  |
| `LocalFallbackTwoDarkWitness` | Steered generator for the two-dark short (module only) | (no .cfg) | simulation |  |
| `scratch-LocalFallbackTwoDarkShortW` | Two dark: enclosed party short in a bad schedule | fails — expected | simulation (steered) |  |
| `LocalFallbackSilentTimely` | One dark under the duties at the corrected threshold: containment restored, trap closed | holds | bounded (time-cut) + simulation |  |
| `scratch-LocalFallbackSilentTimelyRace` | N5 intact race, unsteered | no hit in ~710 k traces (steered witness instead) | simulation |  |
| `LocalFallbackSTRaceWitness` | Steered generator for the N5 intact race (module only) | (no .cfg) | simulation |  |
| `scratch-LocalFallbackSTRaceW` | Step 1 = Delay: the payee-adjacent relay stranded on the delivery's tick | fails — expected | simulation (steered) |  |
| `scratch-LocalFallbackSilentTimelyDetour` | Detour witness, unsteered | not run — superseded by the steered `scratch-LocalFallbackSTDetourW` | — |  |
| `LocalFallbackSTDetourWitness` | Steered generator for the dark-relay detour strand (module only) | (no .cfg) | simulation |  |
| `scratch-LocalFallbackSTDetourW` | Step 3 = Delay + 1 at Delay 2: the naive spacing fails past a dark relay | fails — expected | simulation (steered) |  |
| `scratch-LocalFallbackSilentTimelyRel` | Probe: a release still happens under the duties + crash | witness found | simulation |  |
| `scratch-LocalFallbackSilentTimelyClean` | Probe: the clean ending still reachable under the duties + crash | witness found | simulation |  |
| `LocalFallbackTimelyD2` | Release spacing (13.62): N4 intact green at Step 3 = Delay + 1, Delay 2 — the intact floor still holds when the detour penalty is nil | holds | bounded (time-cut) + simulation |  |
| `scratch-LocalFallbackTimelyRaceD2` | N4 Delay-2 race at Step 2 = Delay, unsteered | no hit in 45.6 M states / 385 k traces (steered witness instead) | simulation |  |
| `LocalFallbackTimelyRaceD2Witness` | Steered generator for the N4 Delay-2 race (module only) | (no .cfg) | simulation |  |
| `scratch-LocalFallbackTimelyRaceD2W` | Step 2 = Delay at Delay 2: the payee-adjacent relay C stranded on the delivery's tick | fails — expected | simulation (steered) |  |
| `scratch-LocalFallbackTimelyRelD2` / `...CleanD2` | Rel/Clean non-vacuity under the N4 D2 green constants | both witness found | simulation |  |
| `LocalFallbackSilentTimelyD2` | Release spacing (13.62): N5 one-dark green at the detour-corrected Step 4 = ⌊(N−2)·Delay/2⌋+1, Delay 2 — containment restored where the naive Delay + 1 stranded | holds | bounded (time-cut) + simulation |  |
| `scratch-LocalFallbackSilentTimelyRelD2` / `...CleanD2` | Rel/Clean non-vacuity under the N5 D2 green constants | both witness found | simulation |  |
| `LocalFallbackLate` | Late payee under the four duties: harm contained to its direct partner | holds | bounded (time-cut) + simulation |  |
| `scratch-LocalFallbackLateShort` | Late-payee C-short, unsteered | no hit in 600 k traces (steered witness instead) | simulation |  |
| `LocalFallbackLateWitness` | Steered generator for the late-payee C-short (module only) | (no .cfg) | simulation |  |
| `scratch-LocalFallbackLateShortW` | The late payee strands its payer-side direct partner under all four duties | fails — expected | simulation (steered) |  |
| `scratch-LocalFallbackLateSlack` | Three-duty B-strand, unsteered | not run — superseded by the steered `scratch-LocalFallbackLateSlackW` | — |  |
| `LocalFallbackLateSlackWitness` | Steered generator for the three-duty B-strand (module only) | (no .cfg) | simulation |  |
| `scratch-LocalFallbackLateSlackW` | Without the apply duty the harm lands one seat further | fails — expected | simulation (steered) |  |
| `scratch-LocalFallbackLateRel` | Probe: a release still happens under the late-payee duties | witness found | simulation |  |
| `scratch-LocalFallbackLateClean` | Probe: the clean ending still reachable under the late-payee duties | witness found | simulation |  |
| `LocalFallbackByz` | Byzantine withholding receiver: nobody beats walk-away (`UnitRangeA`) | holds | bounded (time-cut) + simulation |  |
| `scratch-LocalFallbackByzGain` | The withholder nets exactly +1 off its direct partner | fails — expected | simulation |  |
| `scratch-LocalFallbackByzRefuser` | A live refuser is observationally dead (C9) | fails — expected | simulation |  |
| `scratch-LocalFallbackByzEarly` | Early release armed: holding set + `UnitRangeA` (self-harm only) | holds | bounded (time-cut) + simulation |  |
| `scratch-LocalFallbackByzEarlyChit` | Probe: the early-release chit really lands | witness found | simulation |  |
| `LocalCarriedPayee` | L1 all-honest 4-node base: carried release holding set | holds | bounded + simulation |  |
| `scratch-LocalCarryProbe` | Probe: a unilateral carried release really attaches | witness found | simulation |  |
| `scratch-LocalCarryWaveProbe` | Probe: carried release moves a hop | witness found | simulation |  |
| `scratch-LocalPayeeSinkProbe` | Probe: loss carried all the way to the payee | witness found | simulation |  |
| `scratch-LocalLateCommitProbe` | Probe: late commit on carried-released tally moves nothing | witness found | simulation |  |
| `scratch-LocalReverseCarryProbe` | Probe: carried release reverses an already-committed tally | witness found | simulation |  |
| `scratch-LocalCarriedUnordered` | Unordered carry: holding set minus chain law still holds | holds | bounded + simulation |  |
| `scratch-LocalCarriedUnorderedStart` | Unordered carry: remote token lets payer start an unwind | fails | simulation |  |
| `LocalCarriedConverge` | L1 one break (D dark): containment holds | holds | bounded + simulation |  |
| `scratch-LocalCarriedRepairedCC` | L1: L0's short party now rests even | witness found | simulation |  |
| `scratch-LocalCarriedDarkSinkCC` | L1: loss parks on the dark party; +1 at payer | witness found | simulation |  |
| `LocalCarriedTwoBreaks` | L1 two breaks: containment holds | holds | bounded + simulation |  |
| `scratch-LocalCarriedIsolatedCT` | L1: isolated C frees itself with no live partner | witness found | simulation |  |
| `scratch-LocalCarriedDarkShortCT` | L1: loss on dark D; +1 at dark B | witness found | simulation |  |
| `LocalCarriedDropMid` | L1: carrier crashes mid-wave | holds | bounded + simulation |  |
| `scratch-LocalCarriedLossAtDropCDW` | L1: loss ends at the dropout B | witness found | simulation |  |
| `LocalCarriedDropMidWitness` | Steered generator for the loss-at-dropout witness (module only) | (no .cfg) | simulation |  |
| `scratch-LocalCarriedHandoffCD` | L1: carried release survives its carrier crashing | witness found | simulation |  |
| `LocalCarriedCircular` | L1 ring, no crash: everyone even at rest | holds | bounded + simulation |  |
| `scratch-LocalCarriedFullUnwindCR` | L1 ring: full carried unwind reachable | witness found | simulation |  |
| `scratch-LocalCarriedWrapCarryCR` | L1 ring: originator carries across the wrap | witness found | simulation |  |
| `scratch-LocalCarryPinned` | Regression: token layer frozen with carry off | holds | bounded |  |
| `LocalConfirmPaid` | L2a all-honest base: healed rest even, confirmation pins | holds | bounded + simulation |  |
| `scratch-LocalConfirmProbe` | Probe: confirmation signs and spreads | witness found | simulation |  |
| `scratch-LocalConfirmPaidProbe` | Probe: clean confirmed ending (payee ships) reachable | witness found | simulation |  |
| `scratch-LocalReassertProbe` | Probe: a released tally really re-asserts under L2a | witness found | simulation |  |
| `scratch-LocalConfirmHealedRest` | Probe: healed rest with a real re-assert reachable | witness found | simulation |  |
| `scratch-LocalPayeeHealA` | Probe: shipped payee re-asserts its own receive | witness found | simulation |  |
| `scratch-LocalShipLossRaceA` | Probe: pre-heal ship-loss state reachable under L2a (transient) | witness found | simulation |  |
| `scratch-LocalConfirmGrace1` | Probe: last-instant release still outrun and re-asserted | witness found | simulation |  |
| `LocalConfirmRaceA` | L2a with lift2: only a re-assert exceeds the credit limit | holds | bounded + simulation |  |
| `scratch-LocalOverliftProbe` | L2a: honest giver at BoundL + 1 | fails — expected | simulation |  |
| `LocalConfirmRaceB` | L2b with lift2: L1 value laws hold, never overlifts | holds | bounded + simulation |  |
| `scratch-LocalShipLossProbe` | L2b: shipped payee reversed for good | fails — expected | simulation |  |
| `LocalConfirmPartial` | L2a one break (D dark): holding set | holds | bounded + simulation |  |
| `scratch-LocalConfirmNotProof` | Confirmation stands while a released chit sits elsewhere | fails | simulation |  |
| `scratch-LocalBlindConfirm` | Unsteered: party holds confirmation without commit evidence | no hit (unsteered) | simulation |  |
| `scratch-LocalBlindConfirmW` | Steered: confirmation held without the commit evidence it attests | witness found | simulation |  |
| `LocalBlindConfirmWitness` | Steered generator for blind-confirm witness (module only) | (no .cfg) | simulation |  |
| `scratch-LocalConfLostDark` | Unsteered: payer signs confirmation then crashes | no hit (unsteered) | simulation |  |
| `scratch-LocalConfLostDarkW` | Steered: lost confirmation, payee stuck not short | witness found | simulation |  |
| `LocalConfLostWitness` | Steered generator for lost-confirmation witness (module only) | (no .cfg) | simulation |  |
| `LocalConfirmN5` | L2a five nodes all honest: holding set | holds | bounded + simulation |  |
| `scratch-LocalConfirmRemoteN5` | Confirmation coexists with released middle tally | fails | simulation |  |
| `LocalConfirmCircular` | L2a ring: rest laws hold (minus confirmed-chit-stands) | holds | bounded + simulation |  |
| `scratch-LocalConfirmWrapRelease` | Ring: originator's confirmed give released via wrap carry | fails — expected | simulation |  |
| `scratch-LocalConfirmNone` | Confirmation switch "none" reproduces L1 exactly | holds | bounded |  |
| `scratch-LocalConfirmPinned` | Regression: L2 variables frozen with switches off | holds | bounded |  |
| `LocalByzHideCommit` | Payee hides its commit: honest contained, within −1..+1 | holds | bounded + simulation |  |
| `scratch-LocalByzHiderForfeit` | Probe: hiding payee forfeits its own payment | witness found | simulation |  |
| `LocalByzRelayHide` | Interior relay withholds: honest contained, within −1..+1 | holds | bounded + simulation |  |
| `scratch-LocalByzRelayShort` | Probe: honest B transiently short, heals at rest | witness found | simulation |  |
| `LocalByzFalseSilent` | Relay fakes a carried release: containment still holds | holds | bounded + simulation |  |
| `scratch-LocalByzChitLands` | Probe: byzantine release chit lands on the record | witness found | simulation |  |
| `scratch-LocalByzFalseCarryFires` | Probe: ungrounded carried chit visible to a chain audit | witness found | simulation |  |
| `scratch-LocalByzLaunder` | Payee pays though nothing timed out (laundering) | witness found | simulation |  |
| `LocalByzRefuseRelease` | Payer's receiver refuses release: within −1..+1 | holds | bounded + simulation |  |
| `scratch-LocalByzPayerStuck` | Probe: payer stuck past grace with a live refuser | witness found | simulation |  |
| `LocalByzNoConfirm` | Payer withholds confirmation: L2a degenerates to L1 | holds | bounded + simulation |  |
| `scratch-LocalByzCleanUnshipped` | Probe: clean commit, confirmation never signed, payee unshipped | witness found | simulation |  |
| `LocalByzTerminusDouble` | Payee double-signs, recovery armed: honest even at recovery rest | holds | bounded + simulation |  |
| `scratch-LocalByzBothFaces` | Probe: honest node holds both commit and void from payee | witness found | simulation |  |
| `scratch-LocalByzFullRecov` | Probe: full-recovery rest reachable | witness found | simulation |  |
| `LocalColludePayeeW` | Payee + its giver collude: coalition ≤ +1, clawback at rest | holds | bounded + simulation |  |
| `scratch-LocalColludePeak` | Probe: coalition +1 peak reached (transient) | witness found | simulation |  |
| `LocalColludeUV` | Two adjacent relays collude (6 nodes): coalition ≤ +1 | holds | bounded + simulation |  |
| `scratch-LocalColludeLaunderUV` | Probe: two-hop laundering reaches payee | witness found | simulation |  |
| `LocalColludePayerPayee` | Payer + payee under L2a: overlift no deeper than BoundL + 1 | holds | bounded + simulation |  |
| `scratch-LocalByzTimedOverlift` | Probe: coalition times the overlift against honest C | witness found | simulation |  |
| `scratch-LocalConfirmHealedPP` | Probe: healed rest reachable in payer+payee attack | witness found | simulation |  |
| `LocalByzCircular` | Cheating ring originator, everything armed: honest even at rest | holds | bounded + simulation |  |
| `scratch-LocalRemoteShortBS` | unsteered search for the matching steered witness (…W) | no hit (unsteered) | simulation |  |
| `scratch-LocalIsolatedShortTB` | unsteered search for the matching steered witness (…W) | no hit (unsteered) | simulation |  |
| `scratch-LocalCarriedLossAtDropCD` | unsteered search for the matching steered witness (…W) | no hit (unsteered) | simulation |  |

## Independent audit ([recovery](recovery.md#independent-audit-2026-12-08))

Configs in [`../audit/`](../audit/), written by `run.sh`. Results and states are in the recovery file.

| Config | Result |
|---|---|
| `base4` | holds (complete) |
| `collude4` | holds (complete) |
| `nocarry4` | violated |
| `paid4` | violated |
| `payee4` | holds (complete) |
| `payee5col` | holds (complete) |
| `payeepaid5` | holds (complete) |
| `payeering4` | holds (complete) |
| `pivotal4` | violated |
| `probe-base4` | violated |
| `probe-collude4` | violated |
| `probe-payee4` | violated |
| `probe-payee5col` | violated |
| `probe-ring4` | violated |
| `probe-short4` | violated |
| `probe-two5` | violated |
| `ring4` | holds (complete) |
| `ringorig4` | holds (complete) |
| `two5` | holds (complete) |
| `two5global` | holds (complete) |
| `two6`, `two6global` | nothing found; stopped at 15 minutes |

## [leading-mix](leading-mix.md) — R-final study (13.6 model + 13.603)

| Config | Checks | Result | Search | Also used in |
|---|---|---|---|---|
| `LocalMix3` | The mix armed together, byzantine payee, 3 parties (R-final) | holds as far as searched (complete search measured intractable — model ticket) | bounded + simulation |  |
| `LocalMix3Honest` | Same, honest payee: recovery armed yet inert; finality live | holds | **complete** (~45 min, model ticket) |  |
| `LocalMix3Repair` | The R-repair twin carrier (studied by 13.606) | holds as far as searched (model ticket) | bounded + simulation |  |
| `LocalMixTimely` | Kept assumptions (three duties, delivery bound), recovery armed: nobody short at any rest | holds (incl. `FallbackContainmentA`, `NeverStuckShortRestA`, `ProbeNoStrandL` positive) | bounded (depth 16) + simulation |  |
| `LocalMix3Silent` | Honest carrier, relay may crash | holds | bounded + simulation |  |
| `LocalMix3RelayHide` | Withholding byzantine relay (no vote face: recovery structurally dead) | holds | bounded + simulation |  |
| `LocalMix3Collude` | Payee + relay colluding: coalition external sum within one unit | holds (`CoalitionWalkAwayMixL`) | bounded + simulation |  |
| `LocalMix4` | Byzantine payee, 4 parties (remote relay exists) | holds as far as searched | bounded (2×9 min checkpointed; **exhaustive deferred**) + simulation |  |
| `LocalMix4Honest` | Honest payee, 4 parties | holds as far as searched | bounded (2×9 min; **exhaustive deferred**) + simulation |  |
| `LocalMix5` | Byzantine payee, 5 parties | holds | bounded + simulation (by design) |  |
| `LocalRingMix4` | 4-ring, byzantine originator sole voter | holds (incl. `RecoveredEvenA`) | bounded + simulation (by design) |  |
| `LocalDirectOff` (re-run) | 13.603 additions are definitions-only: byte-identical counts | holds — 6,099,717 / 893,658 / depth 30, twice | complete | [local-lift](local-lift.md) |
| `scratch-LocalMix3HonestFbContain`, `scratch-LocalMix3HonestRestShort`, `scratch-LocalMix4HonestFbContain` | **The headline: permanent late-message short at the fallback rest, no cheat, no crash** | fails — expected (witness) | witness found (BFS) |  |
| `scratch-LocalMix3{Honest,}StuckShort`, `scratch-LocalMix4StuckShort` | One-step stuck-short fires on the in-flight transient (gossip-carried proof) | fails — expected (witness) | witness found (BFS) |  |
| `scratch-LocalMix3RestShort`, `scratch-LocalMix4RestShort` | Byzantine rest-short with the double not yet in honest hands; promise-double licenses nothing | fails — expected (witness) | witness (BFS / simulation) |  |
| `scratch-LocalMix3FbContain` | Fallback containment violated over free schedules, byzantine carrier | fails — expected (witness) | witness found (BFS) |  |
| `scratch-LocalMix3SilentShort`, `scratch-LocalMix3Race`, `scratch-LocalMix3Refuser` | Adjacent strand (C3/C4), the C11 released-then-ratified race, refusal = outage (C9) | fails — expected (witness) | witness found (BFS) |  |
| `scratch-LocalMix3BothFaces`, `scratch-LocalMix3FullRecov`, `scratch-LocalRingMix4FullRecov` | Double vote in honest hands; full-recovery rest reachable (route and ring) | fails — expected (witness) | witness found (BFS) |  |
| `scratch-LocalMix3RevOnReleased`, `scratch-LocalMix4RevAfterRel`, `scratch-LocalRingMix4RevOnReleased` | Reverse + release share one tally, both orders: value reads none once | fails — expected (witness) | witness found (BFS) |  |
| `scratch-LocalMix3RelWave`, `scratch-LocalMix3RelayGain` | Two releases, no order; the withholding relay's walk-away-sized +1 | fails — expected (witness) | witness found (BFS) |  |
| `scratch-Local{Mix3,Mix4,Mix5,RingMix4,MixTimely}Clean`, `scratch-LocalMixTimelyRel` | Clean ending reachable in every carrier; a release reachable in the duty space | fails — expected (witness) | BFS at 3 / simulation at 4+ |  |

## [leading-mix](leading-mix.md) — R-repair study (13.606)

| Config | Checks | Result | Search | Also used in |
|---|---|---|---|---|
| `LocalMix3HonestRepair` | Honest 3-party carrier, repair ranking: full repair holding set (incl. `MixHealedEvenA`, `FinalValueStableL`, `ConvergesMixL`) | holds | **complete** (45,082,221 distinct, depth 35; 13 × 9-min checkpointed chunks) |  |
| `LocalMix3Repair` (re-run) | Byzantine payee, 3 parties, repair ranking | holds as far as searched | bounded + simulation |  |
| `LocalMix3SilentRepair` | Honest repair carrier, relay may crash (the C4 outage loss stays — a crashed receiver cannot reassert) | holds | bounded + simulation |  |
| `LocalMix3RelayHideRepair` | Withholding byzantine relay under repair | holds | bounded + simulation |  |
| `LocalMix3ColludeRepair` | Payee + relay colluding: the ranking structurally inert (no honest receiver → no release → no reassert) | holds (`NoReassertL` POSITIVE) | bounded + simulation |  |
| `LocalMix4Repair` / `LocalMix4HonestRepair` | 4-party route under repair (byzantine / honest payee) | holds as far as searched | bounded (2 × 9 min checkpointed; **exhaustive deferred**) + simulation |  |
| `LocalMix5Repair` / `LocalRingMix4Repair` | 5-party route / 4-ring under repair (ring: split rest law `RingEvenNoReassertA` + `MixHealedEvenA`) | holds | bounded + simulation (by design) |  |
| `LocalMixTimelyRepair` | Kept duties, repair ranking: does the reassert window ever open? | **fails — the headline surprise**: `NoReassertL` violated (15 states — the payee releases early, votes later, reasserts; duty-legal); `ProbeNoStrandL`, `FallbackContainmentA`, `NeverStuckShortRestA` also fire (mid-repair transient reaches duty-space rests) | witness (BFS + simulation) |  |
| `scratch-LocalMixTimelyRepairRest` | The timely repair set MINUS the four violated statements, PLUS the reassert laws | holds | bounded (depth 16) + simulation |  |
| `scratch-LocalMix3HonestReassert` | The R-final headline loss repaired: release revived by the late commit proof, no cheat, no crash | fails — expected (witness, 12 states) | witness found (BFS) |  |
| `scratch-LocalMix3HonestHealedRest` | The healed rest (release + genuine reassert, everyone even) reachable; `MixHealedEvenA` non-vacuous | fails — expected (witness) | witness found (BFS) |  |
| `scratch-LocalMix3HonestRepairRestShort` | Repair closes the PERMANENT loss, not the window: short at a rest with the fixing proof in transit | fails — expected (witness, 11 states) | witness found (BFS) |  |
| `scratch-LocalMix3RepairRestShort` | The byzantine unfixable rest-short under repair | **witness NOT found as far as searched** (BFS 2 × 9 min, depth 14, 21.2 M distinct + 315 k sim traces) — claim OPEN | bounded + simulation (absence) |  |
| `scratch-LocalMix3OverliftHonest` | H1: `ReservedL = BoundL + 1` with NO cheat; bearer = the honest giver of the reasserted tally | fails — expected (witness, 13 states) | witness found (BFS) |  |
| `scratch-LocalMix3OverliftCeiling` | H1 ceiling `ReservedL <= BoundL + 1`, byzantine carrier, lift2 armed | holds | bounded + simulation |  |
| `scratch-LocalMix3OverliftShapeHonest` | Honest carrier: the only road past `BoundL` is the reassert | holds | bounded (depth 18) + simulation |  |
| `scratch-LocalMix3OverliftRecov` / `scratch-LocalMix3OverliftShapeRecov` | The recovery-weighted overlift: the **void-recommit** second road (the `Exposure1L` NOTE's prediction) is real — no reassert, no recovery, void flipped to commit by the withheld face | fails — expected (witness, 13 states) | witness found (BFS) |  |
| `scratch-LocalMix3Overlift` | Raw reservation metric, byzantine + recovery: the ACCOUNTING-ARTIFACT road (value-dead re-landed orig counted as exposure) | fails — expected (witness, 12 states) | witness found (BFS) |  |
| `scratch-LocalMix3OverliftShape` | Raw shape law, byzantine: broken by the artifact road | fails — expected (witness) | witness found (BFS) |  |
| `scratch-LocalMix3ReverseBeatsReassert` | One tally carrying reassert + recovery chit: the reverse outranks, `BalA` none | fails — expected (witness, 15 states) | witness found (BFS, 2 × 9 min) |  |
| `scratch-LocalMix3NoRelFinal` / `scratch-LocalMix3NoRelRepair` | Ranking identity with no release reachable: byte-identical complete spaces | holds — exactly 45,566,435 / 4,977,717 / depth 33, BOTH halves | complete (~5 min each) |  |
| `LocalDirectOff` (re-run) | 13.606 additions are definitions-only: byte-identical counts | holds — exactly 6,099,717 / 893,658 / depth 30 | complete | [local-lift](local-lift.md) |

## [leading-mix](leading-mix.md) — audit re-check (13.6335)

Re-takes the R-final headline with the two omitted leading-candidate pieces armed as switches
(`GiveCommittedBlocksRelease`, `ChitCarriesProof`; plus `PayeeNeverReleases` for step 3). Honest and timely
carriers only; every byzantine-carrier verdict is unchanged from the R-final study.

| Config | Checks | Result | Search | Also used in |
|---|---|---|---|---|
| `LocalDirectOff` (re-run) | Switches-off byte identity, leg 1 (releases on; exercises Finalize/Refinalize/SignRelease) | holds — exactly 6,099,717 / 893,658 / depth 30 | complete (~50 s) | [local-lift](local-lift.md) |
| `scratch-LocalMix3NoRelFinal` (re-run) | Switches-off byte identity, leg 2 (mix module `LocalMix3`, recovery armed) | holds — exactly 45,566,435 / 4,977,717 / depth 33 | complete (~4.5 min) |  |
| `scratch-LocalMix3HonestFbContainCarry` | Headline re-check, 3-party, both design switches, `FallbackContainmentA` | **fails — the headline survives via the DEADLINE arm** (the seek-arm 11-state witness is gone) | witness found (BFS, 13-state trace, depth 13, 4 s) |  |
| `scratch-LocalMix3HonestRestShortCarry` | Same loss through the rest form `NeverStuckShortRestA` | fails — the same deadline-arm loss at a rest | witness found (BFS, 13-state trace, 5 s) |  |
| `scratch-LocalMix3HonestStuckShortCarry` | One-step `NeverStuckShortMixA` with the carry armed | **in-flight transient GONE**; surviving witness is the deadline-arm loss at a rest (depth 13, was 10) | witness found (BFS, 13-state trace, 5 s) |  |
| `scratch-LocalMix4HonestFbContainCarry` | Headline re-check, 4-party, `FallbackContainmentA` | fails — deadline-arm loss one relay longer (short party = relay C) | witness found (BFS, 17-state trace, depth 17, 6 min 19 s; 62.3 M gen / 12.4 M distinct) |  |
| `scratch-LocalMixTimelyCarry` | Timely leg, both switches: `FallbackContainmentA` + `NeverStuckShortRestA` + one-step `NeverStuckShortMixA` POSITIVE | holds — the residual vanishes and the carry CLOSES the one-step test | bounded (depth 17, 21.9 M / 5.85 M) + simulation (21.3 k traces / 2.64 M states) |  |
| `scratch-LocalMixTimelyRepairCarry` | Step 3: timely R-repair, design switches only (no `PayeeNeverReleases`) | **fails — window still open**: `NoReassertL` violated by the payee self-release (the design switches do not touch it) | witness found (BFS, 15-state trace, depth 15, ~1.5 min) |  |
| `scratch-LocalMixTimelyRepairPayee` | Step 3: all three switches (`PayeeNeverReleases` on) | holds — `NoReassertL` / `ProbeNoStrandL` / `FallbackContainmentA` / `NeverStuckShortRestA`; the payee self-release is the whole window | bounded (depth 17, 21.4 M / 6.47 M, past the depth-15 13.606 violation) + simulation (38.1 k traces / 4.89 M states) |  |

## [partition-unwind](partition-unwind.md) — release-triggered reversal (13.64)

The leading mix, R-final, three 13.6335 switches on, plus `ReleaseTriggeredReversal` (and where stated the L2b
confirmation as an information-only ship gate). Bounded generated/distinct counts are time-cut snapshots with
run-to-run variance under `-workers 4`; verdicts and counterexample depths are exact.

| Config | Checks | Result | Search | Also used in |
|---|---|---|---|---|
| `LocalDirectOff` (re-run) | Switch-off byte identity, leg 1 | holds — exactly 6,099,717 / 893,658 / depth 30 | complete (~50 s) | [local-lift](local-lift.md) |
| `scratch-LocalMix3NoRelFinal` (re-run ×2: after the model edits, and again as the carrier-runs integrity check) | Switch-off byte identity, leg 2 (mix module, recovery armed) | holds — exactly 45,566,435 / 4,977,717 / depth 33, both runs | complete (~4.5 min each) |  |
| `LocalMix3HonestUnwind` | Honest 3-party, unwind armed: full holding set incl. `UnwindContainmentA`, `ProbeValueAllNoneA` (all-or-none), `NeverStuckShortUnwindRestA` (self-fix), the payer-side pins, `FinalValueStableL` | holds | **complete** (15,203,541 distinct, depth 35; 5 × 9-min checkpointed chunks, ~43 min) |  |
| `scratch-LocalMix3HonestUnwindConf` | Same + the L2b conf layer: ship gate (`ConfShieldsPayeeEdgeL`, `ProbeNoShipReversalL`), `ConfirmIsNotGlobalProof` POSITIVE at 3, full conf safety set | holds | **complete** (11,503,613 distinct, depth 35; 2 chunks, ~16 min) |  |
| `scratch-LocalMix3UnwindWave` | The pure release-triggered chain reaches the payee's receive, no double-vote proof anywhere (spiteful-relay witness) | fails — expected (witness, depth 7) | witness found (BFS, 1 s) |  |
| `scratch-LocalMix3UnwindRevPending` | Reversing a still-pending tally is legal and value-inert | fails — expected (witness, depth 8) | witness found (BFS, 1 s) |  |
| `scratch-LocalMix3UnwindCommitOnRev` | A late commit on a reversed tally stays value-dead | fails — expected (witness, depth 14) | witness found (BFS, 6 s) |  |
| `scratch-LocalMix3UnwindFbContain` | `FallbackContainmentA` fires on the pre-wave transient (its `RecovQuietA` conditioner cannot survive the cure) — the reclassification record | fails — expected (witness, depth 13) | witness found (BFS, 4 s) |  |
| `scratch-LocalMix3UnwindRevOnReleased` | A reverse and a release share one tally with BOTH waves armed — value reads none once (`UnitRangeA` / `OneUnitFloorL` alongside) | fails — expected (witness, depth 8) | witness found (BFS, 393 k gen / 125 k distinct, 5 s) |  |
| `scratch-LocalMix3UnwindConfLost` | The payer signs the confirmation and crashes before any push — payee locked forever, nobody short (liveness row) | fails — expected (witness, depth 13) | witness found (BFS, 324 k / 95 k, 4 s) |  |
| `scratch-LocalMix3UnwindShipOwnCommit` | Variant (c): ship on the payee's OWN commit — breaks already at 3 parties (contrast the conf gate's complete green) | fails — expected (witness, depth 14) | witness found (BFS, 563 k / 148 k, 5 s) |  |
| `scratch-LocalMix3UnwindOverliftRaw` | Raw reservation metric: the 13.606 accounting artifact reachable with NO cheat (wave-reversed promised tally, lift2 reuse, late commit re-lands a value-dead orig) | fails — expected (witness, depth 15) | witness found (BFS, 1.75 M / 430 k, 14 s) |  |
| `scratch-LocalMix3UnwindOverliftVal` | Value overlift zero under R-final + unwind: `ProbeNoOverliftRecovL` + `OverliftCeilingL`, lift2 armed | holds as far as searched | bounded (11.15 M distinct, depth 21) + simulation (14.27 M states / 415.5 k traces) |  |
| `LocalMix4HonestUnwind` | 4-party honest frontier, unwind + conf both armed, full holding set incl. `SettledNoHonestShortL`, `VoidEndEvenL` | holds as far as searched | bounded (2 × 9 min: 9.78 M distinct, depth 17, queue 6.02 M) + simulation (4.02 M states / 42.2 k traces) |  |
| `scratch-LocalMix4UnwindValueMoves` | **HEADLINE: the mid-route-release hole** — payer paid, neighbour keeps the unit, sale dead (`ProbeValueAllNoneA`; held complete at 3) | **fails — expected** | witness found (simulation, trace depth 27, 2 s; BFS cut depth 17 / 13.29 M without reaching it) |  |
| `scratch-LocalMix4UnwindShipLoss` | **HEADLINE: shipped on the confirmation, then unwound** (`ProbeNoShipReversalL`; held complete at 3) | **fails — expected** | witness found (simulation, trace depth 36, 3 s) |  |
| `scratch-LocalMix4UnwindConfNotProof` | `ConfirmIsNotGlobalProof` — positive at 3, violated at 4: what the confirmation buys | fails — expected | witness found (simulation, trace depth 44, 3 s; BFS cut depth 17 / 13.2 M) |  |
| `LocalMix3Unwind` | Byzantine 3-party, BOTH waves live: `NeverStuckShortUnwindRestA` (13.603's byzantine rest-short self-fixable), payer-side pins, `RecoveredEvenA` | holds as far as searched | bounded (2 × 9 min: 14.70 M distinct, depth 14) + simulation (4.33 M states / 44.8 k traces) |  |
| `LocalMix3SilentUnwind` | Dark relay: the wave never stalls past a dark giver; only the dark party itself can end short | holds as far as searched | bounded (5.21 M distinct, depth 20) + simulation (5.66 M states / 237.8 k traces) |  |
| `scratch-LocalMixTimelyUnwind` | Kept duties over `TSpecU`: whole holding set incl. one-step `NeverStuckShortMixA` POSITIVE and the ship gate; 5 stability PROPERTIES (safety-checked, no fairness) | holds as far as searched | bounded (4.72 M distinct, depth 17) + simulation (3.00 M states / 24.0 k traces) |  |
| `scratch-LocalMixTimelyUnwindWave` | The wave is NOT structurally dead in duty space (`RecovInertL`; finding 5) — fires over void/released tallies, value-dead | fails — expected (witness, depth 12) | witness found (BFS, 1.56 M / 512 k, 19 s) |  |
| `LocalRingMix4Unwind` | 4-ring, byzantine originator: wrap edge changes no trigger geometry; `UnwindContainmentA` + `RecoveredEvenA` + the payer-side pin | holds as far as searched | bounded (2 × 9 min: 9.17 M distinct, depth 13) + simulation (2.43 M states / 13.5 k traces) |  |
| `scratch-LocalRingMix4UnwindWrap` | The wave crosses the wrap edge with no double-vote proof (`ProbeNoWaveCrossesWrapL`) | fails — expected (witness, depth 5) | witness found (BFS, 1 s) |  |

## [untested-ideas](untested-ideas.md) — Model B, sequential signing (13.631)

| Config | Checks | Result | Search | Also used in |
|---|---|---|---|---|
| `SeqSign3` | Model B, honest 3-ring: at most one complete chain (`NoTwoChains`) + holding set | holds | **complete** (12,698,611 / 1,410,574 / depth 38, ~70 s) |  |
| `SeqSignLinear` | Model B, honest payment route `<<A,B,C>>` (no closing tally) | holds | **complete** (identical counts to SeqSign3 — see the findings caveat) |  |
| `SeqSign4` | Model B, honest 4-ring | holds as far as searched | bounded (9 min checkpointed: depth 20, 86.5 M gen / 19.3 M distinct, queue growing — **exhaustive deferred**) + simulation (70.7 k traces) |  |
| `SeqSign4LastEquiv` | LAST slot equivocates: holding set minus `NoTwoChains` (attributability, self-proving commit) | holds as far as searched | bounded (depth 26, 73.2 M / 12.1 M) + simulation (65.4 k traces) |  |
| `SeqSign4MidEquiv` | NON-last slot equivocates: `NoTwoChains` POSITIVE — the honest successor is the firewall | holds as far as searched | bounded (depth 19, 78.3 M / 19.1 M) + simulation (65.7 k traces) |  |
| `SeqSignStallCrash` | Honest 4-ring, last signer may crash (C9 carrier) | holds as far as searched | bounded (depth 19, 91.1 M / 21.2 M) + simulation (201.5 k traces) |  |
| `SeqSignTimekeeper` | B+A2: chain commit + timekeeper deadline void, byzantine payee, ChainWins reconciliation | holds as far as searched | bounded (depth 18, 116.2 M / 22.5 M) + simulation (98.5 k traces, 13.5 M states, no violation — sim leg captured in review) |  |
| `SeqSignTKFirstWins` | B+A2 with first-wins locks: deadline NC vs withheld chain | **fails — expected** (Atomicity, 16-state trace: permanent split) | witness found (BFS, ~66 s) |  |
| `scratch-SeqSign3Chain` | A complete chain really forms and commits (non-vacuity) | fails — expected (witness, 11 states) | witness found (BFS, 1 s) |  |
| `scratch-SeqSignLinearPayer` | The payer receives the complete chain over the closing message path | fails — expected (witness, 13 states) | witness found (BFS, 1 s) |  |
| `scratch-SeqSign4Split` | Last-slot double: TWO distinct complete chains coexist | fails — expected (witness, 15 states) | witness found (BFS, 3 s) |  |
| `scratch-SeqSign4Stall` | The last-signer withhold stall (slots 1..3 signed, no commit, forever) | fails — expected (witness, 11 states) | witness found (BFS, 1 s) |  |
| `scratch-SeqSign4DoubleHonest` | The double proof assembles in honest hands by gossip | fails — expected (witness, 17 states) | witness found (BFS, 8 s) |  |
| `scratch-SeqSign4MidDouble` | The mid-chain equivocator really signs both links (firewall non-vacuity) | fails — expected (witness, 7 states) | witness found (BFS, <1 s) |  |
| `scratch-SeqSignCrashStall` | The crash stall — identical record to the withhold (C9) | fails — expected (witness, 11 states) | witness found (BFS, 1 s) |  |
| `scratch-SeqSignTKVoidRest` | B+A2 bounded wait: the all-void rest off the timekeeper's deadline NC | fails — expected (witness, 10 states) | witness found (BFS, 1 s) |  |
| `scratch-SeqSignTKFlip` | B+A2 + ChainWins: the withheld chain surfaces after the void lock — the timed flip | fails — expected (witness, 14 states) | witness found (BFS, 10 s) |  |

## [untested-ideas](untested-ideas.md) — Model C, optional "closed" step (13.632)

| Config | Checks | Result | Search | Also used in |
|---|---|---|---|---|
| `ClosedKernel` | Model C honest 2-party kernel: additivity + `ConvergesCommit` + `CommitStable` + `ClosedStable` | holds | **complete** (485,117 gen / 91,132 distinct / depth 24, ~30 s; `CLiveSpec`, `-lncheck final`) |  |
| `ClosedFinal` | Closure-wins finality: a full closed set makes the void final vs a late commit proof (`ClosedStable`, `CommitStable`, safety set) | holds as far as searched | bounded + sim (BFS clean through depth 16, 22,569,571 gen / 4,749,389 distinct; **plus depth-60 sim: 30 M+ states / 524 k+ traces, 0 violations — 13.632 review**; exhaustive finish deferred) |  |
| `ClosedFinalProofWins` | Proof-wins ranking: a double-signature proof flips a closed void (`ClosedStable`) | **fails — expected** (depth 12, 788,135 gen / 220,256 distinct) | witness found (BFS, 8 s) |  |
| `ClosedByzClosed` | Ungrounded closed cannot manufacture finality (`NoUngroundedFinality`, `HonestClosedGrounded`, safety set) | holds | **complete** (425,873 gen / 68,798 distinct / depth 21, 6 s) |  |
| `ClosedCheapDoubt` | Safety set under a crashed holdout (ring A-B, `Crashed = {B}`) | holds | **complete** (818,867 gen / 182,264 distinct / depth 25, 12 s) |  |
| `scratch-ClosedKernelAllClosed` | The all-void race completes closure (`VoidFinal` reached) | fails — expected (witness, depth 8) | witness found (BFS, 1 s) |  |
| `scratch-ClosedKernelHeal` | The honest-race heal fires (non-vacuity behind `ConvergesCommit`) | fails — expected (witness, depth 11) | witness found (BFS, 2 s) |  |
| `scratch-ClosedFinalVoidFinal` | Closure completes with a genuine void basis on the finality carrier | fails — expected (witness, depth 9) | witness found (BFS, 1 s) |  |
| `scratch-ClosedFinalBlocked` | The late commit proof arrives at a void-final node and is blocked | fails — expected (witness, depth 11) | witness found (BFS, 4 s) |  |
| `scratch-ClosedFinalSplit` | The permanent honest split closure introduces (void-final vs doubt-window commit) | fails — expected (witness, depth 10) | witness found (BFS, 3 s) |  |
| `scratch-ClosedProofFlip` | Proof-wins doubt window: a signed-closed party still ends commit | fails — expected (witness, depth 10) | witness found (BFS, 2 s) |  |
| `scratch-ClosedCheapDoubt` | One withheld closed → void provisional forever (`AllSignedClosed` unreachable) | fails — expected (witness, depth 6) | witness found (BFS, 1 s) |  |
| `scratch-ClosedByzClosed` | The byzantine ungrounded closed is really modelled | fails — expected (witness, depth 4) | witness found (BFS, 1 s) |  |

## [untested-ideas](untested-ideas.md) — Model D, secession of an innocent arc (13.633)

| Config | Checks | Result | Search | Also used in |
|---|---|---|---|---|
| `SecessionVoid` | Model D void branch, N=5 ring, deadbeat sole voter D (may crash), arc `<<E,A,B,C>>`: supersession only internal, nothing without unanimity, interior square, ends equal-and-opposite under a late commit, remote parties square, unit floor, exact balance pins, supersession final | holds as far as searched | bounded (9-min checkpointed BFS: clean through depth ~13, 41.9 M gen / 10.6 M distinct at the cut — **exhaustive deferred**, checkpoint kept) + simulation (depth 60, 87.5 k traces / 8.7 M states) |  |
| `SecessionComplete` | Model D complete branch (abstract healing lift), same carrier and holding set; identical boundary residue | holds as far as searched | bounded (depth ~13, 41.3 M gen / 10.3 M distinct — exhaustive deferred, checkpoint kept) + simulation (depth 60, 127.8 k traces / 12.4 M states) |  |
| `scratch-SecessionVoidDone` | The secession really lands (all internal edges superseded) | fails — expected (witness) | witness found (simulation, 29 traces, <1 s) |  |
| `scratch-SecessionVoidLateSettle` | The deadbeat commits late and the boundary settles AFTER secession — the EndsEqualOpposite antecedent | fails — expected (witness) | witness found (simulation, 209 k traces / 21.0 M states, 104 s) |  |
| `scratch-SecessionVoidPartial` | Partial secession reachable (and does nothing — the holds row) | fails — expected (witness, depth 5) | witness found (BFS, 342 states, 1 s) |  |
| `scratch-SecessionVoidSupOnCommitted` | A superseded edge meets the old commit (the "disregard a late commit" state) | fails — expected (witness) | witness found (simulation, 155.7 k traces) |  |
| `scratch-SecessionVoidCleanVoid` | The clean leg: deadline NC, all-void, a secede fact coexists | fails — expected (witness) | witness found (simulation, 84 traces, 1 s) |  |
| `scratch-SecessionVoidCommitStrand` | The late-commit race strands a partial secession | **open — not witnessed** (0 in ~660 k traces; components witnessed via ProbeDiagA + the Partial probe; mechanism structural from the SignSecede guard) | argued + component witnesses |  |
| `scratch-SecessionCompleteHeal` | The abstract healing lift really commits | fails — expected (witness) | witness found (simulation, 49 traces, <1 s) |  |
| `scratch-SecessionCompleteLateSettle` | The boundary settles late after the heal (complete-branch non-vacuity) | fails — expected (witness) | witness found (simulation, 168.1 k traces) |  |

## [human-stall](human-stall.md) — stall to humans, model ticket (13.651)

| Config | Checks | Result | Search | Also used in |
|---|---|---|---|---|
| `LocalDirectOff` (re-run after the 13.651 model edits, `StallInertL` added) | Switch-off byte identity, leg 1 + the stall layer's off-mode pin | holds — exactly 6,099,717 / 893,658 / depth 30 | complete (~50 s) |  |
| `scratch-LocalMix3NoRelFinal` (re-run after the 13.651 model edits, `StallInertL` added) | Switch-off byte identity, leg 2 (mix module, recovery armed) + the off-mode pin | holds — exactly 45,566,435 / 4,977,717 / depth 33 | complete (~4.5 min) |  |
| `LocalMix3HumanStall` | Honest 3-party stall carrier (`HumanStall` + `SelfHeal` + any-one override, direct void): `HalfStallInertL`, `StalledMovesNoneL`, `OverrideDecidesL`, `KeySeparationL`, `ConvergesHSL`, `NoHonestShortStallRestA`, `StallByPartnersL`, `FinalValueStableL`, full inherited safety set | holds as far as searched | bounded (10 × 9-min checkpointed BFS: clean through depth ~18, 124.5 M gen / 94.9 M distinct, queue 59.8 M — **exhaustive deferred, checkpoint kept** at `/var/tmp/tlc/hs-carrier/26-12-10-23-01-18.073`) + simulation (16.3 M states / 284.7 k traces, 0 violations) |  |
| `scratch-LocalMix3StallForms` | A two-signed stall really forms at the deadline | fails — expected (witness, depth 4) | witness found (BFS, 1 s) |  |
| `scratch-LocalMix3StallHealCommit` | A stalled tally self-heals COMMITTED from the late proof | fails — expected (witness, depth 13) | witness found (BFS, 7 s) |  |
| `scratch-LocalMix3StallHealVoid` | A stalled tally self-heals VOID from the payee's NC | fails — expected (witness, depth 6) | witness found (BFS, 1 s) |  |
| `scratch-LocalMix3StallOvrCommit` | A commit override really decides (any-one quorum) | fails — expected (witness, depth 5) | witness found (BFS, 1 s) |  |
| `scratch-LocalMix3StallOvrVoid` | A void override really decides (direct mode) | fails — expected (witness, depth 5) | witness found (BFS, 1 s) |  |
| `scratch-LocalMix3StallOvrAfterHeal` | The untimed override lands after a self-heal (coexistence; the rank resolves it) | fails — expected (witness, depth 7) | witness found (BFS, 1 s) |  |
| `scratch-LocalMix3StallDarkPartner` | **The central cost**: a dark partner blocks the stall — half-stall on a pending tally, neither release nor stall possible (`Crashed = {B}`) | fails — expected (witness, depth 4) | witness found (BFS, 1 s) |  |
| `scratch-LocalMix3StallWaveVoid` | The WAVE void fires: a void override zeroes through `recov`, no equivocation proof anywhere (`VoidOverrideMode = "wave"`) | fails — expected (witness, depth 6) | witness found (BFS, 1 s) |  |

## [human-stall](human-stall.md) — stall to humans, runs ticket (13.652)

| Config | Checks | Result | Search | Also used in |
|---|---|---|---|---|
| `LocalMix3StallByzRelay` | Routine-key byzantine relay under the stall: `KeySeparationL`, `RecovInertL`, full stall holding set | holds as far as searched | bounded (7-min checkpointed BFS: clean through depth ~16, 37.1 M gen / 7.4 M distinct, queue 4.2 M — checkpoint kept) + simulation (3.2 M states / 48.5 k traces) |  |
| `LocalMix3StallByzPayee` | Routine-key byzantine payee (double-signing voter): recovery LIVE beside the stall; reverse-vs-override rank arms; `KeySeparationL` | **first ran VIOLATED** (`NoHonestShortStallRestA`, depth 11, 24 s — the mid-equivocation-wave transient; law amended with `RecoveredEvenA`'s wave-done exclusion, see human-stall.md); amended law holds as far as searched | bounded (clean through depth ~13, 27.4 M / 7.2 M, queue 5.2 M) + simulation (3.3 M / 30.7 k) |  |
| `LocalMix3StallHighComp` | Stolen payee high key under "any-one" (`ByzOverride` live): holding set stays green — the rank reads the decided fact deterministically | holds as far as searched | bounded (depth ~15, 20.8 M / 4.6 M) + simulation (3.7 M / 69.5 k) |  |
| `LocalMix3StallPayerPayee` | Variant (a) "payer-payee": `NoLatentQuorumL`, `PPConflictNeedsEquivL` + holding set | holds as far as searched | bounded (depth ~17, 20.9 M / 4.1 M) + simulation (2.1 M / 39.1 k) |  |
| `LocalMix3StallPartners` | Variant (a) "stalled-partners": `NoLatentQuorumL` checked at 3 (the -model hand argument) | holds as far as searched | bounded (depth ~17, 20.0 M / 3.9 M) + simulation (2.0 M / 33.2 k) |  |
| `LocalMix3StallPPStolen` | Stolen high key under the JOINT class: `OvrNeedsSoundKeyL` (every decided override carries an uncompromised co-signer), `PPConflictNeedsEquivL` | holds as far as searched | bounded (depth ~16, 22.2 M / 4.0 M) + simulation (2.2 M / 39.2 k) |  |
| `LocalMix3StallWave` | Variant (c) "wave": override-driven `recov` arms of the containment and finality laws | holds as far as searched | bounded (depth ~16, 22.7 M / 4.9 M) + simulation (6.3 M / 107.3 k) |  |
| `LocalMix4HumanStall` | 4-party honest stall carrier (any-one, direct void), full holding set | holds as far as searched | bounded (depth ~13, 15.8 M / 3.8 M, checkpoint kept) + simulation (4.9 M / 47.3 k, mean depth 36) |  |
| `LocalRingMix4HumanStall` | Ring, byzantine originator (recovery live): stall + override on the cycle; byz originator's own tallies structurally unstallable | holds as far as searched | bounded (depth ~12, 15.8 M / 4.1 M) + simulation (3.8 M / 20.5 k) |  |
| `LocalMix5HumanStall` | 5-party honest: no stall-layer verdict flips with a second remote relay | holds as far as searched | simulation only, by design (4.2 M states / 28.1 k traces, depth 60) |  |
| `scratch-LocalMix3StallHonestConflict` | Two honest people sign opposite override faces under "any-one" (the temporal-tiebreak finding) | fails — expected (witness, depth 8) | witness found (BFS, 1 s) |  |
| `scratch-LocalMix3StallUnseenOvr` | Lift decided while a live honest party has not seen the override (who-has-seen split) | fails — expected (witness, depth 7) | witness found (BFS, 1 s) |  |
| `scratch-LocalMix3StallPreStallOvr` | A stolen key decides with NO stall anywhere | fails — expected (witness, depth 4) | witness found (BFS, 1 s) |  |
| `scratch-LocalMix3StallPrePromiseOvr` | A commit override moves value on a never-promised tally | fails — expected (witness, depth 4) | witness found (BFS, 1 s) |  |
| `scratch-LocalMix3StallHighEquiv` | One high key on both faces — self-proving equivocation | fails — expected (witness, depth 4) | witness found (BFS, 1 s) |  |
| `scratch-LocalMix3StallAnyOneStolen` | A decided override carrying ONLY the stolen key (`OvrNeedsSoundKeyL` under "any-one") | fails — expected (witness, depth 4) | witness found (BFS, 1 s) |  |
| `scratch-LocalMix3StallVoidClawback` | Direct void claws back a committed-toward-payee tally, no per-tally fact | fails — expected (witness, depth 14) | witness found (BFS, 20 s) |  |
| `scratch-LocalMix3StallWaveClawback` | The same clawback through `recov`, no equivocation proof | fails — expected (witness, depth 15) | witness found (BFS, 61 s) |  |
| `scratch-LocalMix3StallRefusalLock` | The force-stall refusal kills the override licence too: half-stall at clock end, nothing stalled, licence dead | fails — expected (witness, depth 6) | witness found (BFS, 1 s) |  |
| `scratch-LocalMix3StallProofShield` | Proof vs commit override on one tally: the PROOF wins (default rank) | fails — expected (witness, depth 11) | witness found (BFS, 26 s) |  |
| `scratch-LocalMix3StallOvrBeatsProof` | The same clash: the OVERRIDE wins (`OverrideBeatsProof`) | fails — expected (witness, depth 11) | witness found (BFS, 23 s) |  |
| `scratch-LocalMix3StallPPDisagree` | Honest payer/payee disagreement bricks the joint override (no quorum can ever complete) | fails — expected (witness, depth 8) | witness found (BFS, 1 s) |  |
| `scratch-LocalMix4StallMidSplit` | The 13.64 mid-route split under the stall: mid tally stalled, payer-side tally committed-clean, lift undecided — LOCKED, not a rest | fails — expected (witness, 31-state trace) | witness found (simulation, depth-40 walks, 5 s; BFS clean through depth 15 / 35.2 M distinct first — the shape is deep, trace not minimal) |  |
| `scratch-LocalMix4StallVoidHeals` | A decided void claws back the committed-clean payer-side tally (no "payer paid, sale failed" rest survives a void) | fails — expected (witness, 39-state trace) | witness found (simulation, 2 s) |  |
| `scratch-LocalMix4StallLatentQuorum` | The -model caveat at 4 parties: "stalled-partners" quorum completes on the record with no signing step left to decide | fails — expected (witness, 31-state trace) | witness found (simulation, 2 s) |  |
| `scratch-LocalRingMix4StallForms` | A two-signed stall really forms on the ring (honest pair) | fails — expected (witness, depth 5) | witness found (BFS, seconds) |  |
| `scratch-LocalRingMix4OvrWrap` | A commit override's value crosses the wrap edge exactly as a route edge | fails — expected (witness, depth 7) | witness found (BFS, seconds) |  |
| `LocalMix3StallLassoNoHeal` | Never-acts liveness, SelfHeal OFF (machines-only spec `HSNoHumanSpecL`, equivocation/recovery off — see the lasso-shrink note): `StallsResolveL` | **VIOLATED — expected** (17-state stutter lasso: the record late-commits everything and the stall outlives its own cure) | liveness model-check, periodic check over 1.4 M closed states, 6 min 58 s, 8 workers |  |
| `LocalMix3StallLassoDarkPayee` | Never-acts liveness, SelfHeal ON, payee may crash pre-vote (`HSNoHumanCrashSpecL`) | **VIOLATED — expected** (15-state stutter lasso: half-stall against the dark payee, locked forever) | liveness model-check, 3 min 16 s |  |
| `LocalDirectOff` (re-run after the 13.652 edits) | Byte identity, leg 1 | holds — exactly 6,099,717 / 893,658 / depth 30 | complete (~50 s) |  |
| `scratch-LocalMix3NoRelFinal` (re-run after the 13.652 edits) | Byte identity, leg 2 | holds — exactly 45,566,435 / 4,977,717 / depth 33 | complete (~4 min) |  |

## [untested-ideas](untested-ideas.md) — Model D gaps (13.66)

| Config | Checks | Result | Search | Also used in |
|---|---|---|---|---|
| `SecessionVoid` (re-run after the `SupOutranksDouble` switch) | Byte-identity gate, leg 1: the 13.633 verdicts stand under the default-TRUE switch (state graph identical by construction; this re-run confirms at verdict level, not by count comparison across different cuts) | holds as far as searched | bounded (8-min checkpointed BFS: clean through depth 14, 72.3 M gen / 17.9 M distinct — checkpoint kept) + simulation (depth 60, 133.9 k traces / 13.3 M states) |  |
| `SecessionComplete` (re-run after the `SupOutranksDouble` switch) | Byte-identity gate, leg 2 | holds as far as searched | bounded (depth 14, 73.4 M gen / 18.2 M distinct — checkpoint kept) + simulation (depth 60, 117.3 k traces / 11.4 M states) |  |
| `SecessionDoubleSupWins` | Double-signing stuck party D, sup-wins, recovery wave armed: full 13.633 holding set + `SecessionValueStable`, `BalancePinSD` (the wave hands the boundary loss to the cheat: C = 0, D = −1 once `recov[{C,D}]`), wave-done pair (`SettledNoHonestShortSD`, `XBearsAmountSD`), wave geometry probes | holds as far as searched | bounded (8.5-min checkpointed BFS: clean through depth 12, 32.0 M gen / 8.2 M distinct — **exhaustive deferred**, checkpoint kept) + simulation (depth 60, 10.4 k traces / 2.9 M states) |  |
| `SecessionDoubleProofWins` | Proof-wins, wave armed: the proof-wins holding set (expected failures quarantined in the `*PW` witnesses) — headline `SettledNoHonestShortSD` + `XBearsAmountSD`: at wave done nobody honest short, D bears the −1 under this ranking too | holds as far as searched | bounded (depth 12, 33.2 M gen / 8.5 M distinct — exhaustive deferred, checkpoint kept) + simulation (depth 60, 10.8 k traces / 3.0 M states) |  |
| `SecessionDoubleSupWinsNoRec` | Sup-wins, no wave: 13.633 verbatim — `BalancePinSDNoRec` (= `BalancePinN5`), `EndsEqualOpposite`, full holding set, `ProbeNoRecovery` as a holds invariant | holds as far as searched | bounded (depth 12, 34.2 M gen / 8.7 M distinct — exhaustive deferred, checkpoint kept) + simulation (depth 60, 13.7 k traces / 3.9 M states) |  |
| `SecessionDoubleProofWinsNoRec` | Proof-wins, no wave (the rawest case): the surviving set — unanimity, sup-only-internal, unit floor, geometry, `VoidSafety`, `ProbeNoRecovery` | holds as far as searched | bounded (depth 12, 36.6 M gen / 9.3 M distinct — exhaustive deferred, checkpoint kept) + simulation (depth 60, 14.4 k traces / 4.1 M states) |  |
| `scratch-SecessionDoubleDuringSecede` | D's two conflicting votes exist while the arc has seceded (the carrier's whole premise) | fails — expected (witness) | witness found (simulation, 1 s) |  |
| `scratch-SecessionDoubleReopen` | Proof-wins: a superseded edge reads value again (state probe) | fails — expected (witness, 48-state trace) | witness found (simulation, 1 s) |  |
| `scratch-SecessionDoubleWaveOnSeceded` | The wave attaches `recov` to a superseded internal edge (harmless under sup-wins — value-none both ways; the overlap pinned as tested) | fails — expected (witness, 61-state trace) | witness found (simulation, 15 traces, 1 s) |  |
| `scratch-SecessionDoubleOffSquarePW` | Proof-wins headline cost: re-asserted commits on `{A,B}` + wrap `{E,A}` leave interior = remote member B = +1, E = −1 after the secession landed (`InteriorSquare` = `RemoteSquare` here; one witness covers both) | fails — expected (`InteriorSquare`, 58-state trace, balances B = +1, E = −1) | witness found (simulation, 37 traces, 1 s) |  |
| `scratch-SecessionDoubleArcShortPW` | Proof-wins: a short remote party with ALL its edges already superseded — nothing left to attach | fails — expected (`ShortSitsAtOwnEdge`, 57-state trace, B = −1 / D = +1, both of B's edges superseded) | witness found (simulation, 28 traces, 1 s) |  |
| `scratch-SecessionDoubleEndsResiduePW` | Proof-wins: the 13.633 end-node residue un-pins — full ring re-opened and committed, every balance 0, the landed secession moved nothing | fails — expected (`EndsEqualOpposite`, 60-state trace, all balances 0) | witness found (simulation, 74 traces, 1 s) |  |
| `scratch-SecessionDoubleValueStablePW` | Proof-wins: the supersession's value effect is not stable — a superseded voided edge re-finalizes to commit in one step once its holder carries D's two faces | fails — expected (action property `SecessionValueStable`, 55-state trace, `RefinalizeS` on `{B,C}`) | witness found (simulation, 24 traces, 1 s) |  |
| `SecessionGuardBaseline` (gap 2) | Stuck-guard `StuckGuard = FALSE` byte-identity leg: `SignSecedeG` collapses to `SignSecede`, `SignBT` disabled, no `BT` fact ever created — reachable graph identical by construction to `SecessionVoid`; reproduces the 13.633 holding set (`EndsEqualOpposite`, `BalancePinN5`, `UnitRangeS`, `RemoteSquare`, …) | holds as far as searched | bounded (checkpointed BFS: clean through depth 14, 37.3 M gen / 9.4 M distinct — exhaustive deferred, checkpoint kept) + simulation (depth 60, 33.1 k traces / 3.3 M states) |  |
| `SecessionGuard` (gap 2) | Stuck-guard ON (`StuckGuard = TRUE`): an arc member secedes only once its view carries BOTH end nodes' boundary-timeout attestation (`BT`). Full 13.633 holding set + `GuardNeedsBothBT` (the guard's one real effect — a partial `BT` blocks secession) + the HEADLINE `ProbeNoTwoPartnerBoundaryTimeout` as a HOLDS invariant (the strong "both partners co-sign" guard is unreachable — stuck party D never signs `BT`) | holds as far as searched | bounded (checkpointed BFS: clean through depth 14, 29.1 M gen / 7.4 M distinct — exhaustive deferred, checkpoint kept) + simulation (depth 60, 24.7 k traces / 2.6 M states) |  |
| `scratch-SecessionGuardStillSecedes` (gap 2) | Guard ON: the arc can STILL secede — end nodes sign `BT` on their own clock, every member signs the guarded secede, all three internal edges supersede (guard narrows no whim; D signs nothing) | fails — expected (witness; final state carries `BTSig(C)`, `BTSig(E)`, three internal edges superseded, D held set empty) | witness found (simulation, 32 traces, < 1 s) |  |
| `scratch-SecessionGuardWhimCost` (gap 2) | Guard ON: premature / late-commit leg — arc secedes a merely-slow lift, deadbeat commits late, both boundaries settle, ends hold C = −1 / E = +1 (same ±1 whim price as without the guard) | **open — not witnessed directly** (0 in ~2.4 M traces; under the guard both end-node `BT` facts must cross the full arc before D's late commit, ~doubling `SecessionVoid`'s late-settle critical path); reachability established compositionally — `StillSecedes` gives `SecessionDone` under the guard, and the boundary-commit tail is guard-independent (= `SecessionVoid`'s witnessed `LateSettle`) | argued + component witnesses (simulation, depth-60 and depth-70 legs) |  |
| `SecessionHeal` (gap 3) | The healing lift as a lift of its own (payee-decides tristate `healState`, atomic commit, layered on the void branch): race-matrix pins (`HealMatrixPin` — committed/stuck/pending × late-commit/clean), heal-aware balance set (`UnitRangeH`, `RemoteSquareH`, `InteriorSquareH`, `EndsEqualOppositeH`, `SecededArcSquareH`, `ShortSitsAtOwnEdgeH`), no-stacking (`HealCommitSupersedes`), `HealNeedsUnanimity`, inherited void-layer set alongside, `HealOutcomeStable` + inherited properties | holds as far as searched | bounded (8.5-min checkpointed BFS: clean through depth 13, 54.7 M gen / 13.7 M distinct, queue 9.6 M — **exhaustive deferred**, checkpoint kept at `/var/tmp/tlc/sech/26-12-11-08-10-54.038`) + simulation (depth 60, 137.2 k traces / 13.8 M states) |  |
| `scratch-SecessionHealStuck` (gap 3) | The heal really FAILS after the arc seceded: `healState = "stuck"` with every internal edge superseded (D silent throughout) | fails — expected (witness, 40-state trace) | witness found (simulation, 21 traces, < 1 s) |  |
| `scratch-SecessionHealCleanOverpay` (gap 3) | No-double-spend probe: a COMMITTED heal over a CLEAN original is reachable and square — `UnitRangeH` + `SecededArcSquareH` checked alongside, only the probe trips (no phantom imbalance) | fails — expected (witness, 31-state trace; squareness invariants green on the path) | witness found (simulation, 16 traces, < 1 s) |  |
| `scratch-SecessionHealLateSettle` (gap 3) | Committed row non-vacuity: heal committed AND the original commits late (both boundaries settle) — the matrix pins C = −1, E = +1 through it | fails — expected (witness, 53-state trace: `healState = "committed"`, boundaries commit, internals superseded) | witness found (simulation, 682.4 k traces, ~7 min) |  |
| `scratch-SecessionHealStuckLateCommit` (gap 3) | The worst race: failed heal + original commits late — the ends still hold exactly ±1, unrepaired (the gap-3 headline cell) | **open — not witnessed directly** (0 in ~1.67 M traces, depth-60 + depth-70 legs; the absorbing heal actions make the stuck-then-settle tail far rarer than `SecessionVoid`'s 209 k-trace `LateSettle`); reachability compositional — insert one `HealStuck` at the first full-secede-set point of `SecessionVoid`'s witnessed `LateSettle` trace; balances rest on the `BalH = BalS` identity for non-committed states + 13.633's void pin | argued + component witnesses (simulation) |  |
| `scratch-SecessionHealPendingLateSettle` (gap 3) | The heal-pending transient meets the late commit (where a real system waits while the repair lift flies) | **open — not witnessed directly** (0 in ~0.83 M traces, depth 60); reachability compositional — `SecessionVoid`'s witnessed `LateSettle` trace is verbatim a `SecessionHeal` behavior with `healState` pending | argued + component witnesses (simulation) |  |

## [seal-phase](seal-phase.md) — formal seal, model ticket (13.67)

| Config | Checks | Result | Search | Also used in |
|---|---|---|---|---|
| `LocalDirectOff` (re-run after the 13.67 model edits, `SealInertL` added) | Switch-off byte identity, leg 1 + the seal layer's off-mode pin | holds — exactly 6,099,717 / 893,658 / depth 30 | complete (~54 s) |  |
| `scratch-LocalMix3NoRelFinal` (re-run after the 13.67 model edits, `SealInertL` added) | Switch-off byte identity, leg 2 (mix module, recovery armed) + the off-mode pin | holds — exactly 45,566,435 / 4,977,717 / depth 33 | complete (~5 min) |  |
| `LocalMix3Seal` | Honest 3-party seal carrier, base (i) (no release), default fork: `SealByParticipantsL`, `SealGroundedL`, `ShipSafeSealL`, `SealProofExclusiveL`, `NoHonestShortSealRestA`, `ConvergesSealL` + `ConvergesMixL`, `FinalValueStableL` over `FinalValueSL`, full inherited safety set (`RecovInertL`, `StallInertL`, Atomicity/EdgeAtomicity) | holds as far as searched | bounded (10 × ~9-min checkpointed BFS: clean through depth ~24, 34.3 M distinct, queue 13.7 M at the cut — **exhaustive deferred, checkpoint kept** at `/var/tmp/tlc/seal-carrier/26-12-11-12-49-13.593`) + simulation (depth 60, 6.8 M states / 156.7 k traces, 0 violations) |  |
| `LocalMix3SealByzPayee` | Byzantine payee (double-signing sole voter), default fork, recovery LIVE beside the seal: `SealProofExclusiveL` non-vacuous, `SealGroundedL`, `SealByParticipantsL`, `NoHonestShortSealRestA`, `FinalValueStableL`, byz-safe inherited set (NOT `ShipSafeSealL` — reachable-violated by the payee's own fraud, by design) | holds as far as searched | bounded (2 × ~9-min checkpointed BFS: clean through depth ~13, 9.4 M distinct, queue 7.0 M — checkpoint kept at `/var/tmp/tlc/seal-byz/26-12-11-13-08-36.918`) + simulation (depth 60, 5.3 M states / 42.7 k traces, 0 violations) |  |
| `scratch-LocalMix3SealForms` | A seal really forms (honest participant holding the full proof signs) | fails — expected (witness, trace depth 10) | witness found (BFS, 1 s) |  |
| `scratch-LocalMix3SealComplete` | A COMPLETE seal really forms (all participants signed) | fails — expected (witness, trace depth 14) | witness found (BFS, 5 s) |  |
| `scratch-LocalMix3SealShip` | The payee really HOLDS the complete seal (the ship state, through the held-not-god's-eye delivery layer) | fails — expected (witness, trace depth 18) | witness found (BFS, 45 s) |  |
| `scratch-LocalMix3SealDark` | **The liveness seed**: an absent participant (`Crashed = {B}`) blocks the complete seal at the committed-but-unsealed rest | fails — expected (witness, trace depth 12) | witness found (BFS, 3 s) |  |
| `scratch-LocalMix3SealProofWins` | The fork, proof-wins face (default): sealed lift + `recov`, the PROOF wins (value none on the reversed tally) | fails — expected (witness, trace depth 14) | witness found (BFS, ~4 min, 9.3 M distinct at the violation) |  |
| `scratch-LocalMix3SealWins` | The fork, seal-wins face (`SealBeatsProof`): the same clash, the complete seal SHIELDS the committed tally (value moves on the reversed tally) | fails — expected (witness, trace depth 14) | witness found (BFS, ~4 min, 9.0 M distinct at the violation) |  |
## [seal-phase](seal-phase.md) — formal seal, runs ticket (13.675)

| Config | Checks | Result | Search | Also used in |
|---|---|---|---|---|
| `LocalDirectOff` (re-run after the 13.675 scale edits, and again after `LocalMix5.tla` gained the three 13.6335 switch values it predated — definitions only, named only by the new cfgs) | Byte identity, leg 1 | holds — exactly 6,099,717 / 893,658 / depth 30, both re-runs | complete (~57 s / ~52 s) |  |
| `scratch-LocalMix3NoRelFinal` (re-run twice, same edits) | Byte identity, leg 2 | holds — exactly 45,566,435 / 4,977,717 / depth 33, both re-runs | complete (~5 min each) |  |
| `LocalMix4Seal` | THE HEADLINE: honest 4-party base-(i) seal carrier — `ShipSafeSealL` at the size where the 13.64 confirmation gate broke, full seal + inherited set | holds as far as searched | bounded (~8.5-min checkpointed BFS: clean through depth ~15, 14.3 M gen / 3.39 M distinct, queue 1.9 M — checkpoint kept at `/var/tmp/tlc/run675-mix4seal`) + simulation (depth 60, 5.8 M states / 66.1 k traces) |  |
| `LocalMix4SealByzPayee` | Byz payee D at 4 parties: `SealProofExclusiveL` with an honest party outside `ByzNbhd`, byz-safe set | holds as far as searched | bounded (clean through depth ~12, 22.7 M gen / 5.97 M distinct, queue 4.4 M — checkpoint `/var/tmp/tlc/run675-mix4byz`) + simulation (4.9 M / 25.4 k) |  |
| `LocalMix5Seal` | 5-party honest: no seal-layer verdict flips with a second remote relay | holds as far as searched | **simulation only, by design** (depth 60, 4.2 M states / 28.0 k traces) |  |
| `LocalMix5SealByzPayee` | 5-party byz payee E | holds as far as searched | **simulation only, by design** (depth 60, 4.3 M states / 18.2 k traces) |  |
| `LocalRingMix4Seal` | Ring, byzantine originator A = payer = payee: the seal on the wrap geometry (Participants = every node; A seals via `ByzSealProven`; `PayeeEdgeL` = {D,A}) | holds as far as searched | bounded (clean through depth ~12, 19.2 M gen / 5.09 M distinct, queue 3.8 M — checkpoint `/var/tmp/tlc/run675-ringseal`) + simulation (4.2 M / 21.9 k) |  |
| `LocalMix3SealRelease` | Base (ii) — release armed beside the seal; holding set WITHOUT `NoHonestShortSealRestA` (base (ii) re-admits the R-final release short below the seal, by design) | holds as far as searched | bounded (clean through depth ~19, 28.0 M gen / 4.85 M distinct, queue 1.7 M — checkpoint `/var/tmp/tlc/run675-mix3rel`) + simulation (6.3 M / 142.5 k) |  |
| `scratch-LocalMix4SealShipSafe` | The direct counter to `scratch-LocalMix4UnwindShipLoss` (base (ii) + L2b conf, ship gate = the complete seal): the 13.64 HEADLINE-2 ship-then-unwind shape must NOT occur | **no hit** — `ShipSafeSealL` holds as far as searched | bounded (clean through depth ~16, 30.4 M gen / 6.91 M distinct, queue 3.8 M — checkpoint `/var/tmp/tlc/run675-shipsafe`) + simulation (10.8 M / 119.7 k) |  |
| `scratch-LocalMix3SealRelCoexist` | **Base (ii) coexistence**: a release coexists with the COMPLETE seal — B short −1 at an all-committed fully-sealed rest (`SealExcludesReleaseL`) | fails — expected (**exact minimal BFS counterexample, depth 17**, 36 s, ~175 k states generated at the violation) | witness found (BFS; full trace kept at `/var/tmp/tlc/run675-coexist-trace.log`) |  |
| `scratch-LocalMix4SealVsConf` | The seal vs the confirmation as ship signals: D holds the delivered L2b conf while a release sits on {A,B} and D's held seal set is incomplete (`ProbeNoSealConfGapL`) | fails — expected (61-state trace, **simulation — not minimal**) | witness found (simulation, 2 s; trace kept at `/var/tmp/tlc/run675-vsconf-trace.log`) |  |
| `scratch-LocalMix4SealProofWins` | Proof-wins fork face at 4 + exclusivity non-vacuity: `seal = {A,B,C,D}` with `recov[{A,B}]` on a committed edge (`ProbeNoProofWinsSealL`) | fails — expected (54-state trace, simulation — not minimal) | witness found (simulation, 1 s; trace kept at `/var/tmp/tlc/run675-pw4-trace.log`) |  |
| `scratch-LocalRingMix4SealShip` | The ring's ship state: originator-payee A assembles all four signatures (`sheld[A] = {A,B,C,D}`) | fails — expected (60-state trace, simulation — not minimal) | BFS first cut at depth 12 / 7.7 M distinct WITHOUT the shape; then simulation (1 s; trace kept at `/var/tmp/tlc/run675-ringship-trace.log`) |  |
| `scratch-LocalMix3SealComplete` (re-run, overhead read) | Complete seal at 3: payee vote at trace state 9 → sealed at 14 | fails — expected (exact BFS, depth 14) | witness found (BFS, 5 s) |  |
| `scratch-LocalMix3SealShip` (re-run, overhead read) | Payee holds the complete seal at 3: vote at 9 → ship at 18 | fails — expected (exact BFS, depth 18) | witness found (BFS, 42 s) |  |
| `scratch-LocalMix4SealComplete` | Complete seal at 4 (overhead): minimal shape deeper than a slot's BFS | fails — expected (47-state trace, simulation — not minimal) | BFS attempt cut at depth 18, 76.0 M gen / 16.6 M distinct, no hit (checkpoint `/var/tmp/tlc/run675-m4complete`); then simulation (2 s) |  |
| `scratch-LocalMix4SealShip` | Payee D holds the complete seal at 4, out-of-order `sheld` assembly | fails — expected (55-state trace, simulation — not minimal) | witness found (simulation, 2 s; BFS not attempted — strictly deeper than SealComplete's, whose BFS already cut) |  |
| `LocalMix3SealLassoDarkParty` | Liveness: `SealsCompleteL` (conditioned on the committed record — deviation documented in seal-phase.md) under `SealNoHumanCrashSpecL` | **DEFERRED — no verdict**: cut at 4.2 M distinct / depth 19, ~2.6 M closed states checked, ~19 min (4 workers). TLC liveness cannot checkpoint-chain, so the leg is not agent-runnable at this size — **kept for an out-of-band run** (log `/var/tmp/tlc/run675-lasso-attempt.log`). The finding is carried by the exact `scratch-LocalMix3SealDark` witness + the action-set argument (argued, not run — seal-phase.md § Liveness) | liveness model-check, cut without verdict |  |

## [escalation-ladder](escalation-ladder.md) — escalation ladder, model ticket (13.68)

| Config | Checks | Result | Search | Also used in |
|---|---|---|---|---|
| `LocalDirectOff` (re-run after the 13.68 model edits, `LadderInertL` added) | Switch-off byte identity, leg 1 + the ladder layer's off-mode pin | holds — exactly 6,099,717 / 893,658 / depth 30 | complete (~55 s) |  |
| `scratch-LocalMix3NoRelFinal` (re-run after the 13.68 model edits, `LadderInertL` added) | Switch-off byte identity, leg 2 (mix module, recovery armed) + the off-mode pin | holds — exactly 45,566,435 / 4,977,717 / depth 33 | complete (~5.5 min) |  |
| `LocalMix3Ladder` | Honest 3-party ladder carrier, base (i), `VoidNeedL = 2`: exclusivity bounds (`SealVoidExclusiveL`, `BilatSealExclusiveL` — vacuous here by the one-signature discipline), `HalfBilatVoidInertL`, `NoHonestShortLadderRestA`, `ConvergesLadderL`, `CatchUpL`, `LadderKeySeparationL`, `VoidDecidedSoundL` + `NoLatentVoidQuorumL`, `FinalValueStableL` over `FinalValueLadderL`, full inherited seal/ledger set (NOT `ConvergesMixL`/`ConvergesSealL`/`NoHonestShortSealRestA` — each deliberately violated on ladder carriers, successors named) | holds as far as searched | bounded (2 × ~9-min checkpointed BFS: clean through depth ~16, 44.9 M gen / 12.3 M distinct, queue 7.5 M — **exhaustive deferred, checkpoint kept** at `/var/tmp/tlc/ladder-carrier/26-12-11-18-03-42.031`) + simulation (depth 60, 12.7 M states / 237.9 k traces, 0 violations) |  |
| `LocalMix3LadderStolen` | The stolen HIGH key (`HighCompromised = {C}`, node honest): `VoidNeedsSoundKeyL` + `BilatNeedsSoundKeyL` (one stolen key decides nothing alone — the 13.651 any-one fix measured) + the full carrier holding set | holds as far as searched | bounded (~9-min checkpointed BFS: clean through depth ~15, 47.0 M gen / 6.85 M distinct, queue 4.0 M — checkpoint kept at `/var/tmp/tlc/ladder-stolen/26-12-11-18-30-51.808`) + simulation (depth 60, 7.2 M states / 132.0 k traces, 0 violations) |  |
| `scratch-LocalMix3LadderRepair` | A repair roll call really convenes — ONE signer, no partner | fails — expected (exact BFS, 4-state trace) | witness found (BFS, 1 s) |  |
| `scratch-LocalMix3LadderRepairSeal` | Rung 2's commit arm: roll call convened, then the machine seal COMPLETES (no human commit fact) | fails — expected (exact BFS, 15-state trace, 24.3 M gen at the violation) | witness found (BFS, ~2 min) |  |
| `scratch-LocalMix3LadderMajVoid` | Rung 2's void arm: 2-of-3 HIGH-key votes decide the lift void | fails — expected (exact BFS, 6-state trace) | witness found (BFS, 1 s) |  |
| `scratch-LocalMix3LadderBilatVoid` | Rung 3: a bilateral void completes (both partners, one tally) | fails — expected (exact BFS, 5-state trace) | witness found (BFS, 1 s) |  |
| `scratch-LocalMix3LadderBoundary` | The secession boundary falls on a CONSENTER: the short party of a completed bilateral void is a signer (minimal trace: the payee relinquishes its pending receive) | fails — expected (exact BFS, 6-state trace) | witness found (BFS, 1 s) |  |
| `scratch-LocalMix3LadderSealRestExcl` | Why `NoHonestShortSealRestA` is excluded from ladder carriers: {A,B} bilaterally voided beside record-committed edges — honest B at −1 while `AllDealtL` holds, by B's own signature | fails — expected (exact BFS, 14-state trace) | witness found (BFS, ~1.5 min) |  |
| `scratch-LocalMix3LadderRefusalGone` | THE REFUSAL LOCK IS GONE (vs 13.651's `ProbeNoRefusalLockL`): byz relay B never cooperates — A convenes alone, A + C vote-void to a decision | fails — expected (exact BFS, 5-state trace) | witness found (BFS, 1 s) |  |
| `scratch-LocalMix3LadderSealVoidCoexist` | The exclusivity antecedent: sealed AND majority-voided coexist at the predicted price — `seal = {A,B,C}`, `vvoid = {B,C}`, exactly `VoidNeedL = 2` double-signers (`Byzantine = {B,C}`, both HIGH keys stolen) | fails — expected (37-state trace, **simulation — not minimal**) | BFS first cut clean at depth ~12, 177.3 M gen / 35.9 M distinct, ~10 min, without the shape; then simulation (1 s) |  |
| `scratch-LocalMix3LadderVoidNeed1` | Boundary `VoidNeedL = 1`: the strict-majority ASSUME REJECTS the config at startup (the one-key void quorum refused by construction) | TLC exits at the ASSUME — the rejection is the result | startup rejection (1 s) |  |
| `scratch-LocalMix3LadderVoidNeedAll` | Boundary `VoidNeedL = 3 = N` (collapses toward the seal's all-N): the majority void still fires with all three voting | fails — expected (exact BFS, 6-state trace) | witness found (BFS, 1 s) |  |

## [escalation-ladder](escalation-ladder.md) — escalation ladder, runs ticket (13.681)

| Config | Checks | Result | Search | Also used in |
|---|---|---|---|---|
| `LocalDirectOff` (re-run after the 13.681 edits — definitions only in `Local.tla` § 13.681 and the Mix modules) | Byte identity, leg 1 | holds — exactly 6,099,717 / 893,658 / depth 30 | complete (~1.7 min) |  |
| `scratch-LocalMix3NoRelFinal` (re-run, same edits — `LocalMix3.tla` gained the 13.681 lasso spec, definitions only) | Byte identity, leg 2 | holds — exactly 45,566,435 / 4,977,717 / depth 33 | complete (~5.9 min) |  |
| `LocalMix4Ladder` | Honest 4-party ladder carrier, base (i), `VoidNeedL = 3`: the 3-party holding set one relay longer — exclusivity bound at ≥ 3 double-signers, `NoHonestShortLadderRestA` with an honest party outside any quorum, `ConvergesLadderL`, `CatchUpL`, decided-once both ways, `FinalValueStableL`, full inherited seal/ledger set | holds as far as searched | bounded (~9-min checkpointed BFS on a shared box: clean through depth ~11, 17.4 M gen / 3.30 M distinct, queue 2.26 M — checkpoint kept at `/var/tmp/tlc/run681-m4ladder/26-12-11-19-45-44.727`) + simulation (depth 60, 3.7 M states / 35.3 k traces, 0 violations) |  |
| `LocalMix4LadderByzPayee` | Byz payee D beside the rungs — `recov` live: seal-vs-recov fork + void-vs-recov agreement with a real reversal; `NoHonestShortLadderRestA` unamended (its built-in recovery carve-out absorbed the transient — no law-conditioning needed at scale) | holds as far as searched | bounded (clean through depth ~10, 16.1 M gen / 3.81 M distinct, queue 2.97 M — checkpoint `/var/tmp/tlc/run681-m4byz/26-12-11-19-45-44.736`) + simulation (2.5 M / 14.0 k, 0 violations) |  |
| `LocalMix5Ladder` | 5-party honest: no ladder verdict flips with a second remote relay, no new short | holds as far as searched | **simulation only, by design** (depth 60, 4.5 M states / 36.1 k traces, 0 violations) |  |
| `LocalRingMix4Ladder` | The ladder on the wrap geometry, byzantine originator A: `VoidNeedL = 3` over all four with the quorum forced onto honest {B,C,D} | holds as far as searched | bounded (clean through depth ~10, 13.8 M gen / 3.23 M distinct, queue 2.54 M — checkpoint `/var/tmp/tlc/run681-ringladder/26-12-11-20-02-07.479`) + simulation (2.2 M / 12.4 k, 0 violations) |  |
| `scratch-LocalMix4LadderMajVoid` | Rung 2's void arm at 4: 3-of-4 HIGH-key votes decide | fails — expected (exact BFS, depth 7) | witness found (BFS, 1 s) |  |
| `scratch-LocalMix4LadderVoidOneDark` | Rung 2 survives ONE dark party (`vvoid = {A,B,D}`, `down = {C}`) — the fixed count needs no specific participant | fails — expected (exact BFS, depth 8) | witness found (BFS, 2 s) |  |
| `scratch-LocalMix4LadderRung2Dead` | Rung 2 DIES at two dark (B, C down, live {A,D} = 2 < 3, no vote cast): the dead state is reached; the forever is the action-set argument at the probe | fails — expected (exact BFS, depth 6) | witness found (BFS, 1 s) |  |
| `scratch-LocalMix4LadderRung3DarkPartner` | Rung 3 DIES at a dark partner: B's half on {B,C} beside crashed C frees nothing, forever | fails — expected (exact BFS, depth 6) | witness found (BFS, 1 s) |  |
| `scratch-LocalMix4LadderRepairSeal` | Rung 2's commit arm at 4 — the gossip-reach question: the MIDDLE relay B convenes (`repair = {B}` first) and the machine seal completes to all four over route-constrained Peers (the cycle A–B–C–D–A) | fails — expected (47-state trace, **simulation — not minimal**, under the reachability-sound `NoVoidSignedConstraintL`; plain simulation self-poisons — ~100 M states over three seeds found nothing: an honest signer that touches a void fact can never seal) | witness found (constrained simulation, 2 s) |  |
| `scratch-LocalMix4LadderMidSplit` | The mid-route split under the ladder: payer paid ({A,B} committed, value live), sale hanging ({B,C} pending), nothing decided | fails — expected (33-state trace, simulation — not minimal; BFS cut clean at depth ~13, 51.0 M gen / 9.1 M distinct, ~8 min, without the shape) | witness found (simulation, 8 s) |  |
| `scratch-LocalMix4LadderVoidRefund` | The majority void closes the split payer-side: committed {A,B} reads none — the payer refunded in-protocol | fails — expected (39-state trace, simulation — not minimal) | witness found (simulation, 2 s) |  |
| `scratch-LocalMix4LadderVoidClawback` | The void clawback (13.652 `VoidClawbackDirect` under the ladder): committed payee-side {C,D} reads none under the decided void | fails — expected (51-state trace, simulation — not minimal; BFS cut clean at depth ~13, 52.3 M gen / 9.2 M distinct, without the shape) | witness found (simulation, 1 s) |  |
| `scratch-LocalMix4LadderCatchUp` | Catch-up state: non-voter A holds the DELIVERED decided void beside its own record-committed unsealed {A,B} — recomputes none (`CatchUpL` is the law; `ProbeNoCatchUpL` the state) | fails — expected (38-state trace, simulation — not minimal) | witness found (simulation, 8 s) |  |
| `scratch-LocalMix4LadderSecessionRest` | THE SECESSION REST at 4: {B,C} bilaterally voided beside committed-but-unsealed neighbours — balance shape in the probe: B +1 / C −1 equal and opposite (both signers), A and D exactly even | fails — expected (32-state trace, simulation — not minimal) | witness found (simulation, 2.5 min / 19.3 M sim states) |  |
| `scratch-LocalRingMix4LadderVoidWrap` | The decided void crosses the WRAP: {D,A} record-committed then read none under the honest-three void | fails — expected (53-state trace, simulation — not minimal) | witness found (simulation, 1 s) |  |
| `LocalMix3LadderLassoDark` | Liveness `LadderResolvesL` under `LadderNoHumanCrashSpecL` (machines fair; crash and rungs allowed, never forced) — EXPECTED VIOLATED (dark party, rungs idle) | **DEFERRED — no verdict**: cut at 9.7 M gen / 2.03 M distinct / depth ~13, ~9 min; periodic temporal checks passed without finding the lasso; liveness cannot checkpoint-chain (the 13.675 precedent) — **kept for an out-of-band run**; the finding is carried by the Rung2Dead witness + the action-set argument | liveness model-check, cut without verdict |  |

## [escalation-ladder](escalation-ladder.md) — escalation ladder, attacks ticket (13.682)

| Config | Checks | Result | Search | Also used in |
|---|---|---|---|---|
| `LocalDirectOff` (re-run after the 13.682 edits — definitions only: `Local.tla` § 13.682 probe, `LocalMix4.tla` 13.682 block) | Byte identity, leg 1 | holds — exactly 6,099,717 / 893,658 / depth 30 | complete (~54 s) |  |
| `scratch-LocalMix3NoRelFinal` (re-run, same edits) | Byte identity, leg 2 | holds — exactly 45,566,435 / 4,977,717 / depth 33 | complete (~5.2 min) |  |
| `LocalMix3LadderByzRelay` | The routine-key cheat beside the rungs (`Byzantine = {B}`, a partner of every tally): `LadderKeySeparationL` carrier-grade — the cheat signs NO ladder fact, its arsenal is silence — plus the full ladder holding set incl. `Atomicity`/`EdgeAtomicity`/`RecovInertL` (RelayHide precedent: non-voter byzantine) | holds as far as searched | bounded (~9-min checkpointed BFS: clean through depth ~14, 39.2 M gen / 8.13 M distinct, queue 5.19 M — checkpoint kept at `/var/tmp/tlc/run682-byzrelay/26-12-11-21-08-17.561`) + simulation (depth 60, 5.9 M states / 82.1 k traces, 0 violations) |  |
| `LocalMix4LadderHighComp` | The stolen HIGH key at 4 parties (`HighCompromised = {C}`, node honest — the first size with quorum slack): `VoidNeedsSoundKeyL`, `BilatNeedsSoundKeyL`, `ProbeNoStolenKeyAloneL` (all-stolen void unreachable — green INVARIANT, the any-one answer) + full carrier holding set | holds as far as searched | bounded (~9-min checkpointed BFS: clean through depth ~11, 37.4 M gen / 5.22 M distinct, queue 3.48 M — checkpoint kept at `/var/tmp/tlc/run682-m4highcomp/26-12-11-21-20-56.289`) + simulation (depth 60, 3.9 M states / 36.9 k traces, 0 violations) |  |
| `scratch-LocalMix4LadderPadded` | The padded majority voids at gain ZERO: decided void by votes exactly {A,B,C} (B, C read as one owner's sybil seats — two real people), every balance 0 | fails — expected (exact BFS, 6-state trace) | witness found (BFS, 1 s) |  |
| `scratch-LocalMix4LadderStolenPadded` | Stolen key + padding combined: decided void by {B,C,D} with C's vote the thief's, B/D one owner — one voluntary person + thief; balances 0 (the honest-cooperation floor is in KEYS, not people) | fails — expected (exact BFS, 6-state trace) | witness found (BFS, 1 s) |  |
| `scratch-LocalMix4LadderMinorityRefuse` | A refusing minority (A, D cast no ladder fact) cannot stop rung 3: the honest pair's bilateral void of {B,C} completes without them, while rung 2 stays stuck below the count | fails — expected (exact BFS, 5-state trace) | witness found (BFS, 1 s) |  |
| `scratch-LocalMix4LadderRefusalGone` | The refusal lock stays gone at 4: C never cooperates, B convenes ALONE, {A,B,D} vote-void to a decision | fails — expected (exact BFS, 6-state trace) | witness found (BFS, 1 s) |  |
| `scratch-LocalMix4LadderStolenBilatShort` | The stolen half imposed on the theft victim: sealed C at −1 under a thief-forged bilateral half completed by B — the equivocation evidence pointing at the victim | **expected VIOLATED — NOT witnessed**: 2 × ~25 M simulation states (plain + under `StolenBilatConstraintL`) and ~7-min constrained BFS (clean through depth ~16, 76.5 M gen / 8.5 M distinct) missed the shape; carried by the two-part guard-subset argument (verbatim replay of `scratch-LocalMix4LadderSecessionRest` for the −1 boundary; the missing `n \notin seal` guard on `ByzBilatVoid` for the `C \in seal` equivocation, which SecessionRest's honest C-half does not reach) — **kept for an out-of-band run** | searched, not found |  |

## [escalation-ladder](escalation-ladder.md) — out-of-band long runs (2026-12-13)

Fresh starts (the 2026-12-11 checkpoints predate later `Local.tla` edits). Each run time-capped, 5 workers, `-checkpoint 30`; none finished, none found a violation. Numbers are the last progress line before the cap.

| Config | Checks | Result | Search | Also used in |
|---|---|---|---|---|
| `LocalMix3Ladder` (long run) | Same holding set as the 13.68 row | holds as far as searched | bounded (10 h BFS: clean through depth 20, 3.16 G gen / 405.8 M distinct, queue 179.4 M — checkpoint at `/var/tmp/tlc/oob-ladder3/`) |  |
| `LocalMix3LadderStolen` (long run) | Same holding set as the 13.68 row | holds as far as searched | bounded (5 h BFS: clean through depth 18, 1.84 G gen / 211.8 M distinct, queue 103.9 M — checkpoint at `/var/tmp/tlc/oob-ladder3-stolen/`) |  |
| `LocalMix3LadderByzRelay` (long run) | Same holding set as the 13.682 row | holds as far as searched | bounded (5 h BFS: clean through depth 18, 1.60 G gen / 246.8 M distinct, queue 131.2 M — checkpoint at `/var/tmp/tlc/oob-ladder3-byzrelay/`) |  |
| `LocalMix4Ladder` (long run) | Same holding set as the 13.681 row | holds as far as searched | bounded (6 h BFS: clean through depth 15, 1.58 G gen / 238.3 M distinct, queue 148.4 M — checkpoint at `/var/tmp/tlc/oob-ladder4/`) |  |

The queues still grow (none has peaked), so a complete search of any of these is out of reach on this box at these sizes.

## [ballot-voting](ballot-voting.md) — voting in numbered ballots, safety (13.91)

| Config | Checks | Result | Search | Also used in |
|---|---|---|---|---|
| `BallotHonest` | 4 honest, Q = 3, MaxBallot = 2, leaderless: the full safety set under the deadline race alone | holds as far as searched | bounded (2 h BFS + recovery: clean through depth 33, 854.5 M gen / 128.0 M distinct at the cap, continued to 145.7 M distinct, queue still growing — checkpoint `states/26-12-17-16-40-44`) + simulation (depths 60/100, 15.3 M states, 0 violations) |  |
| `scratch-BallotHonestFastCert` | A ballot-0 certificate really forms (the fast path) | fails — expected | witness found (simulation, 4.2 k states) |  |
| `scratch-BallotHonestDivideYes` | Honest voters really divide at ballot 0 and a later ballot decides YES | fails — expected | witness found (simulation, 1.6 k states) |  |
| `scratch-BallotHonestDivideNo` | Same division, a later ballot decides NO | fails — expected | witness found (simulation, 405 states) |  |
| `scratch-BallotHonestDecidedUnseen` | A certificate coexists with an honest later vote the other way (C8/C9 decided-but-unseen) | fails — expected | witness found (simulation, 93 k states) |  |
| `scratch-BallotHonestMaxUndecided` | The model really reaches MaxBallot undecided (model bound, not protocol stalemate) | fails — expected | witness found (simulation, 164 states) |  |
| `scratch-BallotHonestYesThenNo` | Voted-yes-never-confirmed stays unlocked and votes no later | fails — expected | witness found (simulation, 211 states) |  |
| `BallotLiar` | **Headline:** 3 honest + 1 liar, Q = 3, MaxBallot = 2, flooded vote+confirm menu: no split | holds | complete (35.6 M gen / 6.28 M distinct / depth 32, 23 min) |  |
| `scratch-BallotLiarBothSides` | Real quorums count the liar on both sides | fails — expected | witness found (simulation, 18.4 k states) |  |
| `scratch-BallotLiarUncounted` | A liar vote citing a missing quorum is left out (violated in the flooded init, by design) | fails — expected | witness found (initial state) |  |
| `scratch-BallotLiarLateCount` | That vote starts to count the moment its cited quorum appears | fails — expected | witness found (simulation, 25 states) |  |
| `BallotLiarProposer` | Proposer variant, liar proposes ballot 1, flooded full menu incl. lying proposals | holds as far as searched | bounded (checkpointed BFS + recovery: clean through depth 23, 47.0 M distinct, queue still growing — checkpoint `states/26-12-17-16-40-47`) + simulation (depths 60/80/120, 3.15 M states, 0 violations) |  |
| `scratch-BallotProposerFollow` | An honest voter really follows a justified proposal | fails — expected | witness found (simulation, 9 states) |  |
| `scratch-BallotProposerLockReject` | An honest voter really rejects a justified proposal over its lock | fails — expected | witness found (simulation, 182 states) |  |
| `BallotDarkLiar` | 2 honest + 1 dark + 1 liar, Q = 3: safety with a silent voter | holds | complete (40.6 k gen / 11.8 k distinct / depth 22) |  |
| `BallotOneShot` | MaxBallot = 0 control: the hardened one-vote rule | holds | complete (17.1 k / 2.6 k / depth 18) |  |
| `scratch-BallotOneShotStalemate` | The voting-rules bound-3 honest stalemate state, in ballot terms | fails — expected | witness found (BFS, 10-step trace) |  |
| `BallotThinQuorum` | Q = 2 of 3, 1 liar: quorums overlap in the liar only | fails — expected (Agreement, 8-step trace) | witness found (BFS, <1 s) |  |
| `BallotTwoLiars` | Over budget (2 liars, Q = 3 of 4): the SURVIVING set — SplitAttributable + regressions | holds | complete (26.5 k / 6.8 k / depth 16) |  |
| `scratch-BallotTwoLiarsSplit` | Agreement really fails over budget | fails — expected (8-step trace) | witness found (BFS, <1 s) |  |
| `scratch-BallotTwoLiarsConfirms` | ConfirmsImplyQuorum over budget — ticket hypothesis said FAIL; it HOLDS (needs Byz < Q, not the split budget) | holds — hypothesis contradicted | complete (52.7 k / 13.4 k / depth 16) |  |
| `BallotTwoLiarsNoDouble` | Liar menu without same-slot doubles: every split attributable through fault (b) only | holds | complete (5.7 k / 1.7 k / depth 15) |  |
| `scratch-BallotTwoLiarsNoDoubleSplit` | The split with NO double signature anywhere | fails — expected (9-step trace) | witness found (BFS, <1 s) |  |
| `scratch-BallotNoDoubleLockBreak` | A full split reached while no same-slot double exists (fault (b) the only proof) | fails — expected | witness found (BFS, <1 s) |  |
| `BallotTwoLiarsUnchecked` | Fault-free menu, citation UNCHECKED: the split leaves no provable fault | fails — expected (SplitAttributable, 10-step trace) | witness found (BFS, <1 s) |  |
| `scratch-BallotUncheckedSplit` | Agreement on the same carrier | fails — expected (9-step trace) | witness found (BFS, <1 s) |  |
| `BallotTwoLiarsChecked` | Same menu, citation CHECKED: the liars cannot split | holds | complete (2.5 k / 822 / depth 14) |  |

## [ballot-voting](ballot-voting.md) — voting in numbered ballots, liveness (13.92)

Temporal configs run `SPECIFICATION LiveSpec` with `PROPERTY Terminates` (plus `EventuallyVoid` where
noted); the `*Quiescent` configs check the equivalent invariant `QuiescentDecided` under `LiveReachSpec`
(DAG + weak-fairness argument in `LiveBallot.tla`), and the probes also run under `LiveReachSpec`. A
violation ends the search, so its counts are the exploration at the hit; "complete exploration" means the
queue had emptied. No flood, no symmetry, no constraint in any live config.

| Config | Checks | Result | Search | Also used in |
|---|---|---|---|---|
| `LiveBallotHonest` | Hypothesis 1: 4 honest, Q = 3, leaderless, SyncFrom = 1, MaxBallot = 2 — Terminates | holds (via the Quiescent row; the temporal SCC search was out of reach — stopped at 5.2 M distinct, depth 24, queue growing, ~85 min) | see next row |  |
| `LiveBallotHonestQuiescent` | The same verdict as the invariant QuiescentDecided (+ TypeOK, SafetyAll, HonestNeverBreaksLock) | holds | complete (147.3 M gen / 23.27 M distinct / depth 42, 30 min 17 s, 12 workers) |  |
| `scratch-LiveBallotHonestYes` / `HonestNo` | Each outcome really reached | fails — expected (both) | witnesses found (BFS, 23.6 k / 19.9 k distinct, 4 s) |  |
| `scratch-LiveBallotHonestDivideYes` / `DivideNo` | Ballot 0 really divided, a later ballot decides — each way | fails — expected (both) | witnesses found (BFS, 6.14 M in 5 min 47 s / 666 k in 28 s) |  |
| `LiveBallotDark` | Hypothesis 1: 3 honest + 1 dark — Terminates | holds | complete (348,691 / 78,275 / depth 32, 40 s) |  |
| `scratch-LiveBallotDarkYes` / `DarkNo` / `DarkDivideNo` | Both outcomes + divide-then-void beside a dark voter | fails — expected (all) | witnesses found (BFS, 3.4–20 k, 7–8 s each) |  |
| `LiveBallotLiarLeaderless` | Hypothesis 2: 3 honest + 1 liar, leaderless, staged 2-vote menu, MaxBallot = 2 — Terminates; LiarNoFault + AllLiarVotesCount alongside | fails — as hypothesised (28-state trace; invariants held) | temporal violation (2.80 M gen / 571.7 k distinct explored, 4 min 42 s) |  |
| `LiveBallotLiarLeaderless3` | Same at MaxBallot = 3 (menu + one justified citing vote) | fails — as hypothesised (36-step witness; every liar vote counts, LiarNoFault held) | QuiescentDecided violation (11.84 M / 2.47 M explored to depth 37, 17 min 38 s); the temporal run was stopped as redundant at 2.1 M distinct |  |
| `LiveBallotLiarProposer` | Hypothesis 3 as stated: proposer variant, liar proposes ballot 1, honest A ballot 2, MaxBallot = 2 — Terminates | fails — hypothesis REFUTED (the liar wastes the honest-proposer ballot; 28-step witness) | QuiescentDecided violation (24.5 M / 3.49 M explored, 5 min 22 s); temporal form agrees — Terminates violated, 29-state trace (25.9 M / 3.71 M explored, 55 min 13 s) |  |
| `LiveBallotLiarProposer3` | Hypothesis 3 amended: MaxBallot = 3 — the ballot after the wasted one decides (named strategies) | holds | complete as QuiescentDecided (48.4 M / 7.19 M / depth 48, 11 min 34 s, 12 workers) |  |
| `scratch-LiveBallotProposerYes` / `ProposerNo` / `ProposerDivideNo` | Both outcomes + divide-then-void beside the liar | fails — expected (all) | witnesses found (BFS, 28.0 k / 49.2 k / 576 k; 4–33 s) |  |
| `scratch-LiveBallotProposerLiarLock` | An honest lock really forms in the liar-led ballot 1 while undecided | fails — expected | witness found (BFS, 21.6 k, 2 s) |  |
| `scratch-LiveBallotProposerLockBreakBase` | **13.91 correction:** HonestNeverBreaksLock is FALSE in the proposer variant, under plain Spec | fails — refutes the 13.91 argued claim | witness found (simulation depth 60, 42.7 k states, 2 s) |  |
| `LiveBallotDarkQuorum` | Hypothesis 4: 2 honest + 2 dark — Terminates | fails — expected (15-step stutter) | temporal violation (complete exploration, 1,502 / 605, 1 s) |  |
| `LiveBallotLiarDark` | Hypothesis 4: 2 honest + 1 dark + 1 liar, proposer (dark proposes ballot 1): safe but never finishes | fails — expected (16-step stutter; safety invariants held) | temporal violation (10.7 k / 3.5 k explored, 5 s) |  |
| `LiveBallotNoEvidence` | Hypothesis 5: EvidenceMay = FALSE, proposer variant — EventuallyVoid + Terminates | holds | complete (202,609 / 40,288 / depth 32, 85 s) |  |
| `LiveBallotNeverTimely` | Hypothesis 6: no timely ballot (3 honest, MaxBallot = 1, shrunk twice from 4 honest / MaxBallot = 2) — Terminates | fails — expected (20-step stutter; safety invariants held) | temporal violation (complete exploration, 132,713 / 28,951, 24 s) |  |
| `LiveBallotThree` | Hypothesis 7: the lift's own 3 participants, Q = 3, leaderless — Terminates + TypeOK, SafetyAll, HonestNeverBreaksLock | holds | complete (348,691 / 78,275 / depth 32, 44 s) |  |
| `scratch-LiveBallotThreeFastYes` | Unanimous ballot 0 decides commit at once | fails — expected | witness found (BFS, 4.4 k, 3 s) |  |
| `scratch-LiveBallotThreeDivideNo` | Divided ballot 0, a later ballot decides void | fails — expected | witness found (BFS, 18.3 k, 4 s) |  |
| `LiveBallotThreeDark` | Hypothesis 7: one silent participant stalls the 3-of-3 lift | fails — expected (15-step stutter) | temporal violation (complete exploration, 1,502 / 605, 1 s) |  |
| (13.91 regression re-runs) | `BallotDarkLiar`, `BallotOneShot`, `BallotTwoLiars`, `BallotTwoLiarsChecked`, `BallotTwoLiarsNoDouble`, `BallotThinQuorum` — Ballot.tla byte-identical | identical verdicts; identical state counts on the five holds; ThinQuorum still violates Agreement | complete, 2–22 s each |  |

## [ballot-voting](ballot-voting.md) — a group of timekeepers (13.93)

Half 1 re-reads `Ballot.tla`/`LiveBallot.tla` as timekeeping (yes = receipt, no = expired, evidence = the
payee's commit) — both modules untouched. Half 2 adds the switch-gated untimed referee actions to
`PayeeReferee.tla` (`UntimedRefOn`, FALSE by default); the `PayeeRefereeUntimed*` rows run
`-config <cfg> PayeeReferee.tla`.

| Config | Checks | Result | Search | Also used in |
|---|---|---|---|---|
| `TimekeeperLiar` | Half 1 headline: 3 honest timekeepers + 1 liar, Q = 3, proposer (liar proposes ballot 1), MaxBallot = 1, flooded full menu — Agreement, Validity, VoidHasCause | holds | complete (4.20 M gen / 581 k distinct / depth 23, 25 s, 12 workers) |  |
| `TimekeeperTwoLiars` | Over budget: 2 honest + 2 liars, leaderless, MaxBallot = 1, flooded — both certificates form | fails — expected (Agreement, 8-step trace) | witness found (BFS, 2.3 k / 940, <1 s) |  |
| `LiveTimekeeperDarkPayee` | Silent payee (EvidenceMay = FALSE) + 1 liar, proposer, SyncFrom = 1 — EventuallyVoid + Terminates (+ TypeOK, SafetyAll) | holds | complete, temporal (202,609 / 40,288 / depth 32, 20 s) |  |
| `LiveTimekeeperDark` | 3 honest + 1 dark timekeeper as ballot-1 proposer, SyncFrom = 1 — Terminates (+ TypeOK, SafetyAll) | holds | complete, temporal (208,024 / 44,528 / depth 33, 11 s) |  |
| `PayeeRefereeUntimed` | Half 2: untimed single-answer honest referee (UntimedRefOn) — the full § 13.4891 honest holding set + PayeeNeverShortOnGoodLift (ticket predicted that one fails; it holds — see the divergence note) | holds as far as searched | bounded (276.1 M / 53.9 M, depth-17 frontier, 8.5 min, 12 workers) + sim (43.2 M states) |  |
| `scratch-PayeeRefereeUntimedExpiredStep` | An expired really SIGNED before the deadline (action property) | fails — expected | witness found (BFS, 27 / 24, depth 3, <1 s) |  |
| `scratch-PayeeRefereeUntimedReceiptStep` | A receipt really SIGNED at/after the deadline (Expire = 0 override; the late-forming certificate) | fails — expected (15-state trace ending in SignReceiptUntimed) | witness found (BFS, 191.3 M / 38.0 M, depth 15, 4.5 min, 12 workers) |  |
| `scratch-PayeeRefereeUntimedFullUnwind` | The full expired unwind really runs untimed | fails — expected (ProbeNoFullExpiredUnwind) | witness found (-simulate, 276 k states) |  |
| `scratch-PayeeRefereeUntimedEarlyForfeit` | THE REMAINING PRICE: payee tally committed AND reversed at now < Expire, everyone honest | fails — expected (ProbeNoEarlyExpiredForfeit, 40-state trace at now = 0) | witness found (-simulate, 893 k states) |  |
| (byte-identity gate) | `scratch-PayeeReferee{Expired,Reversal}Probe` single-worker at HEAD and after the edit | identical counts both sides (40 / 30 depth 3; 231 / 132 depth 4 — equal to the 13.61 record) | single-worker BFS ×4 |  |
| (13.93 regression re-runs) | `PayeeReferee`, `PayeeRefereeAbuse`, `scratch-PayeeRefereePinned` after the edit | no violation, verdicts unchanged | bounded chunks ~2.5 min, 12 workers (56.3 M / 12.4 M d15; 56.6 M / 11.7 M d14; 91.2 M / 18.5 M d16) |  |
## [ballot-voting](ballot-voting.md) — exculpation clause for the lock-break fault (13.96)

`LockBreak` in `Ballot.tla` is amended: the raw 13.91 pair (kept as `RawLockBreak`) is a fault only when
not exculpated by the voter's own quorum-backed re-lock confirm (`ExculpatedBreak`). New invariants
`HonestNeverFaulted`, `SplitAttributableToLiar`, probe `ProbeNoHonestRawLockBreak`. `SafetyAll` is
structurally unchanged (its split conjunct is vacuous within budget), so recorded `SafetyAll` verdicts
stand; the `MaxBallot = 2` long carriers (`BallotLiar`, `BallotLiarProposer`) were not re-run — within
budget the amendment is unreachable there (dependency argument in the findings). No `Timekeeper*` verdict
changes (invariant lists inspected; none checks the split conjunct over budget).

| Config | Checks | Result | Search | Also used in |
|---|---|---|---|---|
| `BallotLiarProposerOne` | **The cure (complete):** BallotLiarProposer shrunk to MaxBallot = 1 (liar proposes ballot 1, flooded full menu) — TypeOK, SafetyAll, HonestNeverFaulted, SplitAttributableToLiar | holds | complete (4.20 M gen / 581 k distinct / depth 23, 2 min 7 s — state counts byte-match `TimekeeperLiar`, the same carrier) |  |
| `scratch-BallotProposerExculpated` | Non-vacuity: an HONEST voter really reaches the raw lock-break pair (so the clause clears a real state) | fails — expected (ProbeNoHonestRawLockBreak, 17-step trace: confirm yes(0), re-lock confirm no(1), follow (no, −1)) | witness found (BFS, 1.62 M / 287 k, 25 s) |  |
| `BallotTwoLiars` (13.96 set) | Over budget, full flooded menus: surviving set now incl. SplitAttributableToLiar, HonestNeverBreaksLock → HonestNeverFaulted | holds | complete (26.5 k / 6.8 k / depth 16 — counts identical to the 13.91 record; pure invariant swap) |  |
| `BallotTwoLiarsNoDouble` (13.96 set) | Over budget, no-double menu: must-pass set is HonestNeverFaulted + regressions — **SplitAttributable removed** (its 13.91 "through fault (b) only" thesis is refuted; next row) | holds | complete (5.7 k / 1.7 k / depth 15 — counts identical to the 13.91 record) |  |
| `scratch-BallotNoDoubleLaunder` | **The launder:** under the honest-safe predicate the liars exculpate their own lock breaks with the real ballot-1 quorum — a split with NO unexculpated fault anywhere | fails — expected (SplitAttributable, 9-step trace) | witness found (BFS, 1.3 k / 500, <1 s) |  |
| `LiveBallotLiarProposer` (+ HonestNeverFaulted) | The exact carrier that refuted HonestNeverBreaksLock (13.92) now passes the amended invariant | holds over the explored space (the run ends at the recorded, expected QuiescentDecided refutation — not a fault accusation) | model-checking via the Quiescent form: invariant checked on all states to the hit (23.9 M gen / 3.41 M distinct, 3 min 13 s, 12 workers); the temporal form (55 min on record) was time-capped undecided at ~18 min / 15.5 M gen / 2.18 M distinct, no violation |  |
| `scratch-LiveBallotProposerLockBreakBase` (repointed) | The 13.92 witness under its 13.96 name: the honest RAW pair, now exculpated rather than a fault — ProbeNoHonestRawLockBreak | fails — expected | witness found (simulation depth 60, 63.5 k states, 1 s) |  |
| (13.96 regression re-runs) | `BallotDarkLiar`, `BallotOneShot`, `BallotTwoLiarsChecked` (their lists still name `HonestNeverBreaksLock`, now the amended predicate), `BallotTwoLiarsUnchecked` | three holds with state counts byte-identical to the records; Unchecked still fails SplitAttributable — expected (9-step trace, one step earlier than the recorded 10: the weaker predicate exculpates sooner) | complete / witness, 1–7 s each |  |

## [ballot-voting](ballot-voting.md) — certificate-gated balance, design (c) (13.98)

`GatedBalance.tla` (new, `EXTENDS Recovery`): the balance layer for "payee decides, certificate-gated".
The group's receipt/expired certificate is an abstract oracle (two monotone god's-eye booleans justified by
`Ballot.tla`'s `Validity`/`Agreement`/`ConfirmsImplyQuorum`); `edge` is written only by the gated
`GatedCommit`/`GatedRelease` (base `Finalize`/`Refinalize` not in `GBNext`); `RecoveryEnabled = FALSE`
(no reversal layer).  Every row runs `-config <cfg> GatedBalance.tla`.  All runs TLC 2026-12-19, 8 workers
(headline BFS leg 4), local-disk `-metadir`.

| Config | Checks | Result | Search | Also used in |
|---|---|---|---|---|
| `GatedWithinBudget` | THE HEADLINE: everyone honest, within the liar budget (Agreement kept) — NoHonestShortGated, NoValueWithoutReceived, NoReleaseWithoutExpired, AgreementGated, UniformSettlement, NoForfeit, GeometryInvGB, TypeInvariantGB; PROPERTIES MonotoneGB, RecoveryStable | holds as far as searched | bounded (BFS 432.3 M gen / 59.5 M distinct, depth-24 frontier, 23 min) + sim (-depth 80, 167.5 M states, 18 min, 0 violations) + argued (uniformity induction, findings); **complete finish deferred to a human/CI batch run** |  |
| `GatedOverBudget` | Two liars of four (OverBudget): NoHonestShortGated — the priced split | fails — expected (16-step trace: {A,B} void beside {B,C}/{C,D} commit; Bal A 0, B −1, C 0, D +1 — one unit honest→honest across the seam) | witness found (BFS 5.80 M / 1.13 M, 16 s) |  |
| `GatedSilentPayee` | Byzantine = {D} (silent payee — GBNext has no byzantine action): all-void, nobody short; ProbeNoReceived + ProbeNoCommitValue must HOLD (CertReceived never fires) | holds | complete (5.26 M / 626 k / depth 29, 15 s) |  |
| `scratch-GatedPinned` | Add-a-variable regression: OracleOn off — ProbeNoReceived, ProbeNoExpired, ProbeNoCommitValue, ProbeNoRelease, GeometryInvGB all HOLD; MonotoneGB, RecoveryStable | holds | complete (324.4 M / 35.3 M / depth 40, 17 min 43 s) |  |
| `scratch-GatedOverBudgetGates` | Over budget, the gates still hold: NoValueWithoutReceived, NoReleaseWithoutExpired (+ TypeInvariantGB, GeometryInvGB; MonotoneGB, RecoveryStable) | holds as far as searched | bounded (BFS 294.4 M gen / 42.8 M distinct, depth-23 frontier, 20 min) + sim (-depth 80, 124.2 M states, 16 min, 0 violations) |  |
| `scratch-GatedOverBudgetAgreement` | Over budget: both certificates really form | fails — expected (AgreementGated, 14-step) | witness found (BFS 1.35 M / 286 k, 5 s) |  |
| `scratch-GatedOverBudgetUniform` | Over budget: a fully-settled lift whose tallies disagree | fails — expected (UniformSettlement, 16-step) | witness found (BFS 5.93 M / 1.16 M, 15 s) |  |
| `scratch-GatedOverBudgetMixed` | Over budget: the mixed terminal really reached | fails — expected (ProbeNoMixed, 16-step) | witness found (BFS 5.78 M / 1.13 M, 15 s) |  |
| `scratch-GatedReceivedProbe` | A received certificate really forms | fails — expected (ProbeNoReceived, 13-step) | witness found (BFS 639 k / 148 k, 3 s) |  |
| `scratch-GatedExpiredProbe` | An expired certificate really forms (instantly — the degenerate timing) | fails — expected (ProbeNoExpired, 2-step) | witness found (BFS 51 / 42, <1 s) |  |
| `scratch-GatedCommitValueProbe` | Value really flows behind a received certificate | fails — expected (ProbeNoCommitValue, 14-step) | witness found (BFS 1.25 M / 281 k, 5 s) |  |
| `scratch-GatedReleaseProbe` | Credit really releases behind an expired certificate | fails — expected (ProbeNoRelease, 3-step) | witness found (BFS 350 / 205, <1 s) |  |
| `scratch-GatedAllCommitProbe` | The full PAID terminal really reached (every tally committed — NoForfeit's antecedent) | fails — expected (ProbeNoAllCommit, 15-step) | witness found (BFS 2.05 M / 448 k, 6 s) |  |
| `scratch-GatedLateCommit` | THE (c)-vs-(b) CONTRAST: expired first, the payee commits anyway — all-void walk-away, every balance 0, no forfeit | fails — expected (ProbeNoLateCommitWalkAway, 15-step: CertExpired at step 7, the payee's C at step 15) | witness found (BFS 2.54 M / 544 k, 8 s) |  |

## [ballot-voting](ballot-voting.md) — leaderless raw attribution (13.99)

The leaderless variant keeps the UNAMENDED lock-break fault (`RawLockBreak`, the pre-13.96 `LockBreak`):
honest voters structurally never produce the raw pair when `UseProposer = FALSE` (every honest later vote is
`VoteLater`, which cites `seenB >= lockB`), so it stays honest-safe AND catches the launder the 13.96
exculpation clause admits. New invariants `HonestNeverRawLockBreak`, `SplitAttributableRaw`,
`SplitAttributableToLiarRaw` and probe `ProbeNoLiarRawAtSplit` in `Ballot.tla` (additive — no recorded
verdict or state count changed). All runs TLC 2026-12-19, 4 workers, `-deadlock`.

| Config | Checks | Result | Search | Also used in |
|---|---|---|---|---|
| `BallotLiarOne` | **The cheapest complete 3-active-honest carrier:** BallotLiar at MaxBallot = 1 (3 honest + 1 liar, Q = 3, leaderless, flooded vote+confirm menu, symmetry {A,B,C}) — TypeOK, SafetyAll, HonestNeverRawLockBreak | holds | complete (295,933 gen / 56,003 distinct / depth 23, 6 s) |  |
| `BallotTwoLiars` (13.99 set) | Over budget, full flooded menus: + HonestNeverRawLockBreak, SplitAttributableRaw, SplitAttributableToLiarRaw (all existing kept) | holds | complete (26,515 / 6,757 / depth 16, 4 s — counts byte-identical to the 13.91/13.96 record; pure invariant addition) |  |
| `BallotTwoLiarsNoDouble` (13.99 set) | **The headline:** over budget, no-double menu — SplitAttributableRaw + SplitAttributableToLiarRaw (the attribution the 13.96 launder defeated under the amended predicate) + HonestNeverRawLockBreak + regressions | holds | complete (5,743 / 1,657 / depth 15, 1 s — counts byte-identical to the record) |  |
| `BallotDarkLiar` (13.99 set) | The raised bound MaxBallot = 2 (2 active honest + 1 dark + 1 liar): + HonestNeverRawLockBreak | holds | complete (40,563 / 11,753 / depth 22, 6 s — counts byte-identical to the record) |  |
| `scratch-BallotNoDoubleRawFault` | At a no-double split, some liar's raw lock-break pair really is present (the mirror of scratch-BallotNoDoubleLaunder) | fails — expected (ProbeNoLiarRawAtSplit, 9-step: yes cert ballot 0 {B,C,D}, no cert ballot 1 {A,C,D}; liars C, D each hold confirm(0,yes) + vote(1,no,−1)) | witness found (BFS 1,545 / 568, 1 s) |  |
| `BallotLiar` + `HonestNeverRawLockBreak` (MaxBallot = 2, 3 active honest) | **Deferred (not agent-runnable, ~23 min):** the flip-flop bound at three active honest — add `HonestNeverRawLockBreak` to `BallotLiar.cfg` INVARIANTS, then `./bin/tlc BallotLiar.tla` | deferred — argued bound-independent (structural) + carried by `BallotDarkLiar` (complete MaxBallot = 2, 2 honest) and `BallotLiarOne` (complete 3 honest, MaxBallot = 1) | human/CI batch run; expected no violation at the recorded 35.6 M gen / 6.28 M distinct / depth 32 |  |

## [ballot-voting](ballot-voting.md) — nominator liability, the liability chit (13.991.2)

`GatedLiability.tla` (new, `EXTENDS GatedBalance`): the guarantee chain as a monotone per-tally liability chit
(`liab` — Recovery's `recov` construction, direction swapped: a settled-short honest giver zeroes its own
committed giving tally, waving the −1 proposer-ward) plus the leaderless recovery leg (`vrecov`, one unit
V → D on the nominator↔voter tally, gated on `Attributable` ≈ `SplitAttributableToLiarRaw`).  The voter V is a
value-layer counterparty only (not in `Voters` — the oracle already abstracts the panel's voting).  Every row
runs `-config <cfg> GatedLiability.tla`.  All runs TLC 2026-12-19, 4 workers (`./bin/tlc` default), `-deadlock`,
local-disk `-metadir`.  The three headline configs and the pinned regression are bounded BFS + simulation —
the same deferral as `GatedWithinBudget` / `scratch-GatedOverBudgetGates` — **complete finishes deferred to a
human/CI batch run.**

| Config | Checks | Result | Search | Also used in |
|---|---|---|---|---|
| `GatedLiabilityWithinBudget` | Budget kept, bond DORMANT: LiabilityDormant + the full GatedWithinBudget set (gates, AgreementGated, UniformSettlement, NoHonestShortGated, NoForfeit, GeometryInvGB) + NoHonestShortLiable, LiabilityWithinCap, NominatorNeverAhead, LiabJustified, VRecovJustified; PROPERTIES MonotoneGL, MonotoneGB, RecoveryStable | holds as far as searched | bounded (BFS 139.2 M gen / 22.0 M distinct, depth-21 frontier, 7.5 min) + sim (-depth 80, 48.3 M states, 5.5 min, 0 violations); **complete finish deferred to CI** |  |
| `GatedLiabilityProposer` | **THE HEADLINE (question 2):** over budget, split laundered (Attributable off) — NoHonestShortLiable (the chain repairs the GatedOverBudget seam), NominatorBearsResidual (exactly one unit), LiabilityWithinCap, NominatorNeverAhead, both gates, LiabJustified, VRecovJustified | holds as far as searched | bounded (BFS 141.8 M gen / 22.1 M distinct, depth-21 frontier, 7.5 min) + sim (-depth 80, 24.4 M states, 5.5 min, 0 violations); **complete finish deferred to CI** |  |
| `GatedLiabilityLeaderless` | Over budget + Attributable (SplitAttributableToLiarRaw's variant): CheatRecovered (nominator whole, V at −1) + the whole proposer set | holds as far as searched | bounded (BFS 119.4 M gen / 18.8 M distinct, depth-21 frontier, 7.5 min) + sim (-depth 80, 30.3 M states, 5.5 min, 0 violations); **complete finish deferred to CI** |  |
| `scratch-GatedLiabilityPinned` | Add-a-variable regression: LiabilityOn off over budget — LiabilityDormant, GeometryInvGB, TypeInvariantGL HOLD; MonotoneGL, MonotoneGB, RecoveryStable — every wrapped action pins liab AND vrecov | holds as far as searched | bounded (BFS 215.2 M gen / 32.1 M distinct, depth-22 frontier, 7.5 min) + sim (-depth 80, 91.3 M states, 5.5 min, 0 violations); **complete finish deferred to CI** |  |
| `scratch-GatedLiabilityChargedProbe` | The liability chit really fires over budget | fails — expected (ProbeNoLiabilityCharged, 17-step) | witness found (BFS 11.06 M / 2.06 M, 25 s) |  |
| `scratch-GatedLiabilityResidualProbe` | The fully-CHARGED terminal really reached — NominatorBearsResidual's exact antecedent (trace: void/void/commit, liab on {C,D}; balances A 0, B 0, C 0, D 0 against intended +1 — the nominator one unit short) | fails — expected (ProbeNoChargedTerminal, 17-step) | witness found (BFS 10.83 M / 2.03 M, 17 s) |  |
| `scratch-GatedLiabilityRecoveryProbe` | The nominator → voter recovery leg really fires (Attributable on) | fails — expected (ProbeNoVoterRecovery, 18-step) | witness found (BFS 22.19 M / 3.95 M, 36 s) |  |
| `scratch-GatedLiabilityRecoveredProbe` | The RECOVERED terminal really reached — CheatRecovered's exact antecedent (nominator whole, V at −1) | fails — expected (ProbeNoRecoveredTerminal, 18-step) | witness found (BFS 22.45 M / 4.00 M, 34 s) |  |
| `scratch-GatedLiabilityMixedProbe` | The mixed terminal still reachable UNDER the liability layer (inherited ProbeNoMixed re-run on this module) | fails — expected (ProbeNoMixed, 16-step) | witness found (BFS 5.45 M / 1.07 M, 16 s) |  |
| `scratch-GatedLiabilityAllCommitProbe` | The full PAID terminal still reachable within budget under the layer (inherited ProbeNoAllCommit) | fails — expected (ProbeNoAllCommit, 15-step) | witness found (BFS 2.84 M / 601 k, 5 s) |  |
| `scratch-GatedLiabilityWaveProbe` (added 13.991.2 review) | The charge WAVES more than one hop — liab on both {B,C} and {C,D} at once (B charges, the now-short C charges, D bears); trace: void/commit/commit, balances A 0, B 0, C 0, D 0 vs intended +1. The single-chit probes only show a charge firing; this shows it waving | fails — expected (ProbeNoTwoHopWave, 18-step) | witness found (BFS 22.18 M / 3.95 M, 76 s) |  |

## tallysim voter-set-acceptance sweep — nomination-backed reading (13.991.3)

Not a TLC run — the oracle-tier network-shape sweep in `packages/tallysim/experiments/voter-set-acceptance/`,
indexed here because it supplies the availability evidence for nominator liability (parent **question 5**). A
fifth trust reading, `nomination-backed`, was added to the acceptance engine (`src/voter-set/{trust,acceptance,
runner}.ts`) and to all seven committed specs, then the sweep was regenerated. Under it a party accepts any voter
the route's proposer bonds for (its own tally partners), so acceptance turns on the proposer's degree, not on
every party's neighbourhood — no hubs, no route-length cliff. The committed artifact grew from **22,032 to 23,256
records** (228 per cell × seed; `nomination-backed` adds 12 = 4 rules × 3 tests, no fraction ladder); the four
earlier readings' records are byte-identical to before. Headline: `3-of-4`/split acceptance 0.74 overall and
0.67 at six parties (where `partners-of-partners` is already 0), with the lowest top-voter share of any reading
(0.09–0.17 vs the hub tier's 1.00). Full tables and the payee-vs-payer endpoint note are in the experiment's
[README](../../../tallysim/experiments/voter-set-acceptance/README.md) § *Finding*.

## [ballot-voting](ballot-voting.md) — nominator stall bond (13.992.2)

`GatedStall.tla` (new, `EXTENDS GatedLiability`): the stall bond of § 13.992 — a bounded logical clock (every
config sets `TimeLimit <- Dl` = 2 ticks, re-enabling the inherited `Tick` that `TimeLimitValue = 0` kept dead
since 13.98), the dark-quorum stall oracle (`PanelDark`: two dark voters of four, no quorum on either side,
NEITHER certificate can ever assemble — `LiveBallotDarkQuorum` imported as a switch, the `OverBudget`
precedent), the additive stall-compensation chit `sliab` (a monotone accrued *amount* per route tally, inward
party → outward party; each under-compensated honest non-proposer raises its own inward tally toward
`rate × Dl`) and the monotone per-party H1 unreserve flag `unreserved`.  Every row runs
`-config <cfg> GatedStall.tla`.  All runs TLC 2026-12-21, 4 workers (`./bin/tlc` default), `-deadlock`,
local-disk `-metadir`.  The two holding configs and the pinned regression are bounded BFS + simulation — the
same deferral as every large `Gated*` run — **complete finishes deferred to a human/CI batch run.**  Half B of
13.992.2 (which variant can stall, within/over budget) adds **no new runs**: it is the argued join over the
existing 13.92 rows (`LiveBallotDarkQuorum`, `LiveBallotLiarLeaderless`, `LiveBallotLiarProposer`) in
[ballot-voting.md](ballot-voting.md) § 13.992.2.

| Config | Checks | Result | Search | Also used in |
|---|---|---|---|---|
| `GatedStallDormant` | Within budget, oracle live, CLOCK LIVE: StallDormant (no charge, no unreserve — the bond is a standing promise, not a per-lift fee) + the full inherited GatedLiabilityWithinBudget set under the re-enabled clock + StallWithinCap, StallProposerNeverAhead, SliabJustified, UnreservedJustified, StallSplitDisjoint; PROPERTIES MonotoneStall, MonotoneGL, MonotoneGB, RecoveryStable | holds as far as searched | bounded (BFS 127.5 M gen / 20.5 M distinct, depth-20 frontier, 9 min) + sim (-depth 80, 28.1 M states, 5.5 min, 0 violations); **complete finish deferred to CI** |  |
| `GatedStallProposer` | **THE HEADLINE (Q1–Q3):** PanelDark (the dark-quorum stall — neither certificate, nothing settles) — ProposerBearsStall (D out exactly rate × Dl × (L−1) at the claims-run terminal), NoPartyUncompensatedStall (everyone else made whole for its own window), StallWithinCap, StallProposerNeverAhead, SliabJustified, UnreservedJustified, StallSplitDisjoint, LiabilityDormant (the SPLIT bond stays dormant in a stall), both gates, AgreementGated | holds as far as searched | bounded (BFS 206.9 M gen / 31.5 M distinct, depth-19 frontier, 9 min) + sim (-depth 80, 26.6 M states, 5.5 min, 0 violations); **complete finish deferred to CI** |  |
| `scratch-GatedStallPinned` | Add-a-variable regression: StallOn off over the LEADERLESS over-budget base (OverBudget + Attributable on, clock live) — StallDormant, GeometryInvGB, TypeInvariantGS HOLD; MonotoneStall, MonotoneGL, MonotoneGB, RecoveryStable — every wrapped action (LiabCharge and VoterRecover included) pins unreserved AND sliab | holds as far as searched | bounded (BFS 241.5 M gen / 36.3 M distinct, depth-21 frontier, 9.5 min) + sim (-depth 80, 56.0 M states, 5.5 min, 0 violations); **complete finish deferred to CI** |  |
| `scratch-GatedStallFiresProbe` | The stall chit really fires — the neither-certificate stall terminal is genuinely reachable | fails — expected (ProbeNoStallCharge, 4-step: Tick, Tick, StallCharge(A)) | witness found (BFS 755 / 362, <1 s) |  |
| `scratch-GatedStallWaveProbe` | The charge WAVES more than one hop and ACCUMULATES — sliab on adjacent tallies {B,C} = 1 < {C,D} = 2, the inner strictly larger (the additive wave, § 13.992's central claim; the split bond's cancelling wave could never show it) | fails — expected (ProbeNoStallWave, 6-step) | witness found (BFS 9,533 / 3,459, <1 s) |  |
| `scratch-GatedStallUnreserveProbe` | A party really unreserves at the deadline (the H1 flag is reachable, not decoration) | fails — expected (ProbeNoUnreserve, 4-step) | witness found (BFS 843 / 390, <1 s) |  |
| `scratch-GatedStallResidualProbe` | The fully-charged stall terminal really reached — ProposerBearsStall's exact antecedent (trace: sliab = (2, 4, 6) = (Dl, 2Dl, 3Dl), every tally still PENDING — a stall settles nothing; StallBal A +2, B +2, C +2, D −6 = −(rate × Dl × 3)) | fails — expected (ProbeNoStallSettledTerminal, 15-step) | witness found (BFS 34.88 M / 5.80 M, 37 s) |  |
| `scratch-GatedStallEarlyCertProbe` | A certificate really can form BEFORE the deadline under the live clock (StallDormant's non-vacuity branch in the dormant config) | fails — expected (ProbeNoEarlyCertificate, 2-step: CertExpired at now 0 — the degenerate timing) | witness found (BFS 24 / 21, <1 s) |  |
| `scratch-GatedStallMixedProbe` | The two-LIAR mixed terminal (one tally committed beside one voided) still reachable UNDER the stall layer and the live clock — the inherited ProbeNoMixed re-run on this module (PanelDark off, OverBudget on) | fails — expected (ProbeNoMixed, 16-step) | witness found (BFS 11.00 M / 2.02 M, 12 s) |  |

## tallysim voter-set-acceptance sweep — nomination-backed-no-stall-bond re-read (13.992.3)

Not a TLC run — the same oracle-tier network-shape sweep in `packages/tallysim/experiments/voter-set-acceptance/`
as § 13.991.3, re-read to supply the **availability evidence for the stall bond** (§ 13.992, the *Availability*
open question handed to 13.992.3 in [ballot-voting.md](ballot-voting.md)). The existing `nomination-backed`
reading already counted a bonded voter as trusted for the `stall` test — it *assumed* a stall bond. The stall
bond is now designed and model-checked (§ 13.992.2 above), and the chosen design **bonds stalls**, so
`nomination-backed`'s stall column is the reading the design supports: `3-of-4`/stall **0.736** (identical to its
split column; `single-referee` and `all-participants` 1.000, `5-of-7` 0.401), unchanged from 13.991.3 and now
confirmed as a measured figure rather than an assumption.

A sixth trust reading, `nomination-backed-no-stall-bond`, was added as the **counterfactual**: identical panel
and identical `c7`/`split`, but the `stall` test is judged by each party's own `partners` set over the proposer's
panel (no bond to lean on). Its stall column **collapses** — `3-of-4`/stall falls from 0.736 to **0.002**,
`single-referee` to 0.052, `5-of-7` to 0.001, and `all-participants` to **0.023**, which reproduces
`partners`/`all-participants`/stall to the record (146 / 6445, the consistency check). So the stall bond is
essentially the *entire* reason group voting stays available against a stall; the split bond alone would leave it
at the 0.002 floor. The committed artifact grew from **23,256 to 24,480 records** (240 per cell × seed; the new
reading adds 12 = 4 rules × 3 tests, no fraction ladder); every earlier record — the four original readings and
`nomination-backed` — is **byte-identical** to before (purely additive). Full tables (Table 5 and the new Table
5a) are in the experiment's [README](../../../tallysim/experiments/voter-set-acceptance/README.md) § *Finding*.
