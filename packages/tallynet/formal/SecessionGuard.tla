----------------------------- MODULE SecessionGuard ----------------------------
(***************************************************************************)
(* Model D with the STUCK-GUARD (13.66, gap 2 of the 13.633 study): does a *)
(* VALIDATOR-CHECKABLE guard exist that tells a genuinely-stuck lift from a *)
(* merely-slow one before licensing an arc to secede?                      *)
(*                                                                         *)
(* THE QUESTION.  13.633's `SignSecede` licenses a secede signature on      *)
(* `now >= Expire /\ Classify(held[m]) = "pending"` — EACH SIGNER'S OWN     *)
(* CLOCK AND OWN VIEW.  Silence is indistinguishable from a crash from a    *)
(* slow-but-honest voter (the C9 withhold/outage identity), so nothing bars *)
(* a WHIM SECESSION: the arc walks away from a lift that was merely slow and *)
(* would have committed.  The backlog (feat-lift-timeout-release.md §       *)
(* Remedy 2, open questions) demands that "who is a deadbeat" be            *)
(* EVIDENCE-BACKED (attributable, per principle 5), not hearsay.  This gap  *)
(* models the strongest evidence check the backlog proposes and lets TLC    *)
(* show what it can and cannot certify.                                     *)
(*                                                                         *)
(* THE CARRIER.  The SecessionVoid N = 5 ring and arc, VERBATIM: ring       *)
(* A-B-C-D-E, flow A -> B -> C -> D -> E -> A, deadbeat D the HONEST sole   *)
(* voter (may crash), innocent arc <<E, A, B, C>>, void branch,            *)
(* Byzantine = {}, RecoveryEnabled = FALSE.  The guard question is about    *)
(* the LICENCE to secede, not about fraud or the recovery wave — so this    *)
(* module leaves both off (gap 1's SupOutranksDouble stays at its default). *)
(*                                                                         *)
(* THE BOUNDARY-TIMEOUT ATTESTATION (`BT`), the smallest rendering of       *)
(* "evidence the end nodes hold".  An END NODE (C = WinnerEnd, E = LoserEnd) *)
(* signs `BT` when its OWN view of its boundary tally with the stuck party  *)
(* is pending past the deadline — the same `now >= Expire /\               *)
(* Classify(held[n]) = "pending"` condition as `SignSecede`, scoped to the  *)
(* end node's boundary edge with D (on this carrier each end's only pending *)
(* edge IS its edge to D, the sole voter).  This is the strongest thing an  *)
(* end node can honestly attest ON ITS OWN.  `BT` is a signed fact living   *)
(* inside the held sets and message bag (the ClosedStep "CL" / Secession    *)
(* "SE" pattern — vote/promise counters filter by face and never see it;    *)
(* Push/Deliver carry it; NO new variable).                                 *)
(*                                                                         *)
(* THE GUARD SWITCH `StuckGuard` (default DEFINITION FALSE, overridden per  *)
(* cfg — the Recovery Nominator pattern, as gap 1 overrode its switches):   *)
(*   StuckGuard = FALSE -> `SignSecedeG` reduces to `SignSecede` and        *)
(*     `SignBT` is disabled: the state graph is BYTE-IDENTICAL to           *)
(*     SecessionVoid (no `BT` fact is ever created).  The baseline leg.     *)
(*   StuckGuard = TRUE  -> `SignSecedeG` additionally requires, in the       *)
(*     signer's own view, that BOTH end nodes have signed `BT` (the         *)
(*     evidence the secession carries).  `GNext` swaps `SignSecedeG` for     *)
(*     `SignSecede` and adds `SignBT`; every other action is inherited.      *)
(*                                                                         *)
(* THE STRONG GUARD IS NOT EXPRESSIBLE.  The backlog LITERALLY proposes a    *)
(* "two-partner agreed timeout at each boundary tally": BOTH partners of    *)
(* each boundary tally co-sign the timeout.  But a boundary partner is the  *)
(* stuck party D, and D BY DEFINITION does not sign.  `SignBT` is restricted *)
(* to {WinnerEnd, LoserEnd} and nothing else ever produces a `BT` face, so  *)
(* `BTSig(D)` can never exist.  `ProbeNoTwoPartnerBoundaryTimeout` — some    *)
(* boundary edge carrying a `BT` from BOTH its partners — is therefore       *)
(* checked as a HOLDS invariant (unreachable), the "none expressible"       *)
(* result: a validator check that needs the stuck party's cooperation can   *)
(* never fire AGAINST the stuck party.                                      *)
(*                                                                         *)
(* EXPECTED (quantify, do not decide):                                      *)
(*   - Premature cost, both switch values: secession landed + boundary      *)
(*     committed late leaves exactly C = -1, E = +1 at the two ends         *)
(*     (`BalancePinN5` / `EndsEqualOpposite`) — the SAME one-unit-each       *)
(*     residue whether the lift was dead or merely slow, because the model  *)
(*     cannot tell them apart.                                              *)
(*   - The guard does NOT narrow the whim case: with StuckGuard = TRUE,      *)
(*     secession is STILL reachable when D is stuck (the ends sign `BT` on   *)
(*     their own clock — `scratch-SecessionGuardStillSecedes`), and the      *)
(*     premature/late-commit leg STILL reaches with the ends holding +-1     *)
(*     (`scratch-SecessionGuardWhimCost`).  `BT` uses the same              *)
(*     own-clock-plus-pending condition as `SignSecede`, so it certifies     *)
(*     nothing `SignSecede` did not — the guard is EXPRESSIBLE BUT           *)
(*     POWER-EQUIVALENT to the bare licence, at the cost of two extra signed *)
(*     facts.  Its ONE real effect: it adds the two ends' `BT` to the        *)
(*     unanimity set, so a partial `BT` (one end only) blocks secession      *)
(*     (`GuardNeedsBothBT`).                                                 *)
(*   - The strong guard is unreachable (`ProbeNoTwoPartnerBoundaryTimeout`   *)
(*     holds) — the headline gap-2 finding.                                 *)
(*                                                                         *)
(* NO ExploreFrontier (commit-wins base).  Run (stream + checkpoint, local  *)
(* -metadir — the NFS throughput trap):                                     *)
(*   ./bin/tlc -checkpoint 4 -fpmem 0.5 -metadir /var/tmp/tlc/secg \        *)
(*       -config SecessionGuard.cfg SecessionGuard.tla                      *)
(* plus a simulation leg: ./bin/tlc -simulate -depth 60 \                   *)
(*       -config SecessionGuard.cfg SecessionGuard.tla                      *)
(***************************************************************************)

EXTENDS Secession, Integers, FiniteSets, TLC

CONSTANTS A, B, C, D, E

CyclesValue    == { <<A, B, C, D, E>> }
PolylinesValue == {}
VotersValue    == {D}
ByzantineValue == {}
CrashedValue   == {D}
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 1
ExpireValue    == 1
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE             \* sound message GC (see Settlement.tla GCed)
RecoveryProofValue   == "equiv-any"
RecoveryEnabledValue == FALSE  \* recovery layer pinned off (no equivocator)
SecessionModeValue == "void"
ArcValue == <<E, A, B, C>>

(* StuckGuard varies per cfg; a TLC cfg overrides a definition only with
   another defined name (the Nominator pattern), hence these two. *)
TrueValue  == TRUE
FalseValue == FALSE

(* Pin the ring's five tally edges including the wrap {E,A}. *)
ASSUME TallyEdges = {{A, B}, {B, C}, {C, D}, {D, E}, {E, A}}

(* The SecessionVoid geometry, carried over verbatim: deadbeat, internal/
   boundary split, end nodes, and the non-empty remote set (the ContainN5
   non-vacuity rule, so RemoteSquare is not vacuous). *)
ASSUME /\ Deadbeats = {D}
       /\ InternalEdges = {{E, A}, {A, B}, {B, C}}
       /\ NonArcEdges = {{C, D}, {D, E}}
       /\ WinnerEnd = C /\ LoserEnd = E
       /\ RemoteParties = {A, B}

--------------------------------------------------------------------------------
(* The guard switch and the boundary-timeout attestation fact.               *)
--------------------------------------------------------------------------------

(* A default DEFINITION (the Recovery Nominator pattern), overridable per cfg
   with CONSTANT StuckGuard <- TrueValue; every cfg that does not mention it
   keeps the baseline FALSE (SignSecedeG = SignSecede, SignBT disabled). *)
StuckGuard == FALSE

ASSUME StuckGuard \in BOOLEAN

(* The two end nodes — the only parties on the arc's side of a boundary edge,
   so the only parties who can honestly attest a boundary timeout. *)
EndNodes == {WinnerEnd, LoserEnd}

BTFace == "BT"

BTSig(n) == Sig(n, BTFace)

BTSignedBy(n, H) == BTSig(n) \in H

(* Both end nodes have signed BT (as seen in H) — the evidence a guarded
   secession carries. *)
BothEndsBT(H) == \A n \in EndNodes : BTSignedBy(n, H)

--------------------------------------------------------------------------------
(* Actions.                                                                  *)
--------------------------------------------------------------------------------

(* An END NODE signs the boundary-timeout attestation — the strongest thing
   it can honestly attest ON ITS OWN: the agreed deadline has passed and its
   own view still classifies its boundary tally with the stuck party pending
   (on this carrier the end's only pending edge IS its edge to the sole voter
   D).  EXACTLY SignSecede's own-clock-plus-pending condition — which is why
   BT certifies nothing SignSecede did not.  Gated by StuckGuard so the
   baseline leg (FALSE) creates no BT fact and stays byte-identical to
   SecessionVoid.  Signs at most once; mutates held only; Push propagates. *)
SignBT(n) ==
    /\ StuckGuard
    /\ n \in EndNodes
    /\ n \notin down
    /\ ~BTSignedBy(n, held[n])
    /\ now >= Expire
    /\ Classify(held[n]) = "pending"
    /\ held' = [held EXCEPT ![n] = @ \cup {BTSig(n)}]
    /\ UNCHANGED <<decision, net, now, down, edge, recov, sup, heal>>

(* The GUARDED secede: 13.633's SignSecede PLUS, under the guard, the
   requirement that the signer's own view already carries BOTH end nodes' BT.
   With StuckGuard = FALSE the extra conjunct is vacuously true, so
   SignSecedeG is SignSecede verbatim (the byte-identity baseline). *)
SignSecedeG(m) ==
    /\ SignSecede(m)
    /\ StuckGuard => BothEndsBT(held[m])

(* The guarded next-state relation: SignSecedeG for SignSecede, SignBT added,
   everything else inherited (the ClosedStep CNext / RefinalizeC swap
   precedent). *)
GNext ==
    \/ \E p \in Participants : PromiseS(p) \/ HonestRefuseS(p)
    \/ \E v \in Voters : VoteS(v) \/ DeadlineVoteS(v) \/ RefuseVoteS(v)
    \/ \E b \in Byzantine : ByzEquivocateS(b) \/ ByzVoteEquivocateS(b)
    \/ \E m \in ArcMembers : SignSecedeG(m)
    \/ \E n \in EndNodes : SignBT(n)
    \/ \E n \in Nodes :
           PushS(n) \/ FinalizeS(n) \/ RefinalizeS(n) \/ RefinalizeVoidS(n)
           \/ CrashS(n) \/ AttachRecoveryS(n)
           \/ AttachSupersede(n) \/ CompleteHeal(n)
    \/ DeliverS
    \/ DropS
    \/ TickS

GSpec == SInit /\ [][GNext]_varsS

--------------------------------------------------------------------------------
(* Invariants and properties.                                                *)
--------------------------------------------------------------------------------

(* The BT face widens the held-set type (the TypeInvariantS / TypeInvariantC
   widened-held pattern).  Only the two end nodes ever sign BT. *)
BTSigs == [signer: EndNodes, face: {BTFace}]

TypeInvariantG ==
    /\ held \in [Nodes -> SUBSET (Signature \cup SecedeSigs \cup BTSigs)]
    /\ decision \in [Nodes -> {"pending", "commit", "void"}]
    /\ IsABag(net)
    /\ \A msg \in BagToSet(net) :
           msg.to \in Nodes
           /\ msg.sigs \subseteq (Signature \cup SecedeSigs \cup BTSigs)
    /\ now \in 0..TimeLimit
    /\ down \subseteq Crashed
    /\ edge \in [TallyEdges -> {"pending", "commit", "void"}]
    /\ recov \in [TallyEdges -> BOOLEAN]
    /\ sup \in [TallyEdges -> BOOLEAN]
    /\ heal \in BOOLEAN

(* THE GUARD'S ONE REAL EFFECT: under the guard, no arc member can have
   seceded unless BOTH ends' BT exist — it adds the two ends' BT to the
   unanimity set (a partial BT, one end only, blocks secession).  Under
   StuckGuard = FALSE it is vacuously true.  Non-vacuous under the guard:
   secession is reachable (scratch-SecessionGuardStillSecedes). *)
GuardNeedsBothBT ==
    StuckGuard =>
        ((\E m \in ArcMembers : SecededBy(m, AllHeld)) => BothEndsBT(AllHeld))

(* THE HEADLINE GAP-2 FINDING — the STRONG guard is NOT expressible.  The
   backlog's "two-partner agreed timeout at each boundary tally" needs BOTH
   partners of a boundary edge to sign the timeout, but one partner of every
   boundary edge is the stuck party D, and D never signs BT (SignBT is
   restricted to the end nodes; nothing else produces a BT face).  So no
   boundary edge ever carries a BT from both partners: this HOLDS.  The arc's
   own side of each boundary (C, E) DOES sign BT — only the deadbeat side
   never does (witnessed: scratch-SecessionGuardStillSecedes reaches
   BothEndsBT, so BTSig(C) and BTSig(E) both exist). *)
TwoPartnerBoundaryTimeout(e) == \A p \in e : BTSignedBy(p, AllHeld)

ProbeNoTwoPartnerBoundaryTimeout ==
    ~(\E e \in NonArcEdges : TwoPartnerBoundaryTimeout(e))

(* The exact steady-state balances on this carrier, both quiescent legs (the
   SecessionVoid BalancePinN5, copied — SecessionGuard EXTENDS Secession, not
   SecessionVoid).  Identical to 13.633: the guard only adds a precondition
   to secede, it never touches the value layer. *)
BalancePinN5 ==
    /\ (SecessionDone /\ BoundaryCommitted) =>
           (BalS(A) = 0 /\ BalS(B) = 0 /\ BalS(C) = -1
            /\ BalS(D) = 0 /\ BalS(E) = 1)
    /\ (SecessionDone /\ NoOldCommitOutside) =>
           (BalS(A) = 0 /\ BalS(B) = 0 /\ BalS(C) = 0
            /\ BalS(D) = 0 /\ BalS(E) = 0)

================================================================================
