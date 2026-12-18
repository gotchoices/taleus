----------------------------- MODULE SilenceStrand ------------------------------
(***************************************************************************)
(* PERMANENT SILENCE, single break (13.48952 — the containment study's     *)
(* who-is-short question, C4/C5/C9, H1): linear lift <<A, B, X, C, D>>     *)
(* (payer A, payee D), payee-decides base (Voters = {D}, 1/1,              *)
(* commit-wins), everyone honest, X in the MIDDLE may crash                *)
(* (Crashed = {X}) — the permanent-silence mechanism: once down, X never   *)
(* pushes, votes, finalises or attaches again.  Expire (1) < TimeLimit     *)
(* (2): the timeout window is reachable and a commit can race it.          *)
(*                                                                         *)
(* THE QUESTION.  The ticket's feared shape: {C,D} ratifies (D is paid by  *)
(* C) while {X,C} — C's receiving tally, toward the silence — never does,  *)
(* leaving C short one unit FOREVER.  What the model actually says:        *)
(*                                                                         *)
(*   - The shape IS reachable (StrandedSS; witness ProbeNoStrandSS), and   *)
(*     while it lasts C is short EXACTLY one unit and nobody else is       *)
(*     short at all (StrandOneUnitSS, StrandNoOtherShortSS).               *)
(*   - But it is TRANSIENT, not permanent: the commit set is              *)
(*     self-proving and EITHER tally partner may record it (R25/R26 —      *)
(*     Finalize/Refinalize write every incident edge), so C itself         *)
(*     ratifies {X,C} the moment the set reaches it, with no signature     *)
(*     from X.  On a single break the honest remainder stays               *)
(*     message-connected (the payee->payer closing link routes around      *)
(*     the silence: D-A directly, so A-B on one side and C-D on the       *)
(*     other both still hear the payee), so the set can always reach C.    *)
(*     ProbeNoSilentRatifySS witnesses the heal happening while X is       *)
(*     DOWN.  A PERMANENT one-unit loss therefore needs the stranded       *)
(*     party to also lose message connectivity — i.e. TWO breaks; that is  *)
(*     SilenceTwoCuts.                                                     *)
(*   - The silent party itself ends EVEN once everything ratifies          *)
(*     (SilentEvenAtDoneSS) — what X carries while silent is reserved      *)
(*     CAPACITY (H1), not value; the capacity layer is the overlift        *)
(*     sibling's.                                                          *)
(*                                                                         *)
(* FALSE TIMEOUTS (C9/C11).  ProbeNoTimeoutAfterCommit (expected HOLD —    *)
(* see Silence.tla): no reverse chit ever lands on a ratified tally, so    *)
(* signing a timeout while holding the commit set is structurally          *)
(* impossible; an EARLY timeout (relative to another party's clock — the   *)
(* skew window Expire < TimeLimit opens) is value-inert and converges      *)
(* (ConvergesS), the reassert restoring any raced value.                   *)
(* ReverseByGiverS pins that the wave cannot cross a silent party: every   *)
(* reverse chit bears its giver's own signature, so a reverse past X       *)
(* exists only in schedules where X itself acted before crashing.          *)
(*                                                                         *)
(* NOTE (carried from SilenceConverge): sole-voter constants — do not      *)
(* port to a byzantine-payee config without re-reading PayeeEquiv.tla.     *)
(*                                                                         *)
(* NO ExploreFrontier (commit-wins discipline + live AttachTimeout).  N=5  *)
(* is state-heavy: the checked legs are a bounded BFS chunk plus           *)
(* -simulate.  Run from packages/tallynet/formal/:                         *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> SilenceStrand.tla    *)
(* (+ -simulate -depth 80 for the simulation sweep).                       *)
(***************************************************************************)

EXTENDS Silence, Integers, TLC

CONSTANTS A, B, X, C, D

CyclesValue    == {}
PolylinesValue == { <<A, B, X, C, D>> }
VotersValue    == {D}              \* the payee is the ONLY voter
ByzantineValue == {}
CrashedValue   == {X}              \* the middle party MAY go permanently dark
CommitNeedValue == 1
VoidNeedValue   == 1
TimeLimitValue == 2
ExpireValue    == 1                \* Expire < TimeLimit: timeout window reachable
AllowLossValue == FALSE
AllowVoteEquivValue == FALSE
RefusalRuleValue == "commitwins"
AllowHonestRefuseValue == FALSE
NetGCValue == TRUE                 \* sound message GC (see Settlement.tla GCed)
RecoveryProofValue   == "equiv-any"  \* inert: no equivocation is producible here
RecoveryEnabledValue == TRUE

(* Pin the linear-route shape: four tally edges, closing link <<D, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, B}, {B, X}, {X, C}, {C, D}}

(* No equivocation is ever produced: every reverse chit is a timeout chit. *)
GeometryInvSS == ReversibleEdges = {}

(* The wave order on the full chain, payer -> silence (recov is monotone,
   so the implications are stable): no tally is reversed before the one
   on its payer side.  With ReverseByGiverS this is the "wave stops at the
   silence" claim: recov[{X,C}] requires X's own signature, so while X
   never acts no reverse exists payee-side of X. *)
WaveOrderedSS ==
    /\ recov[{B, X}] => recov[{A, B}]
    /\ recov[{X, C}] => recov[{B, X}]
    /\ recov[{C, D}] => recov[{X, C}]

(* The ticket's stranded shape: C's giving tally toward the payee ratified,
   its receiving tally toward the silence not (yet). *)
StrandedSS == RuleEffectS({C, D}) /\ ~RuleEffectS({X, C})

(* While stranded, C's loss is EXACTLY one unit (the FullUnwindEven-style
   companion: never more than the one tally's value). *)
StrandOneUnitSS == StrandedSS => BalS(C) = -1

(* The exemption-aware headline (the NoHonestShortPR pattern): in the
   stranded shape the ONLY party worse than its committed-lift intention is
   the silence's payee-side partner C — the harm reaches no one else, in
   particular not the remote payer run (A, B) and not the paid payee D. *)
StrandNoOtherShortSS ==
    StrandedSS => \A n \in Honest \ {C} : BalS(n) >= Intended(n)

(* Once every tally ratifies (partners record the set around the silence),
   the silent party itself ends even — silence costs X capacity (H1), never
   chit-layer value. *)
SilentEvenAtDoneSS == WaveDone => BalS(X) = 0

--------------------------------------------------------------------------------
(* Vacuity probes (deliberately FALSE, scratch .cfgs; each VIOLATION is a   *)
(* reachability witness).                                                    *)
--------------------------------------------------------------------------------

(* The stranded shape is really reached — non-vacuity for the two Strand*
   invariants above. *)
ProbeNoStrandSS == ~StrandedSS

(* THE HEAL WITNESS: C ratifies the shared tally {X,C} by itself — its own
   signature on the orig/reassert entry — while X is DOWN, i.e. permanently
   dark, never to sign again.  This is R25/R26 doing the containment work:
   the self-proving commit set needs no signature from the silent partner,
   so the stranding cannot be permanent on a connected remainder.

   NOTE (tripwire — scope of the "heals" claim): this probe proves the heal
   is REACHABLE.  That the single-break stranding is NEVER permanent is a
   LIVENESS claim (the commit set eventually reaches C over the live D->A
   closing link, sound while AllowLoss = FALSE), which this safety study does
   not model-check — a heal-liveness run is infeasible at N=5 (the README
   liveness budget puts any 3-node live-race config at 10^7-10^8 states).  If
   a cheap liveness carrier for the heal ever appears (a 2-node reduction, or
   a directional SettlementDelivery refinement that shrinks the space), make
   the "always heals" claim a checked [](stranded ~> ~stranded) rather than a
   witness + connectivity argument. *)
ProbeNoSilentRatifySS ==
    ~(/\ X \in down
      /\ \E i \in DOMAIN ledger[{X, C}] :
            /\ ledger[{X, C}][i].kind \in {"orig", "reassert"}
            /\ ledger[{X, C}][i].by = C)

(* THE NEVER-CERTAIN WITNESS (C9): a tally that timed out AND whose giver
   X has since gone permanently dark STILL re-asserts — the commit set
   returns through the other partner and value moves after all.  So a
   reverse chit never proves a lift dead, even when the silence turns out
   to be forever: the only certainty the rule admits is a signed void. *)
ProbeNoSilentReassertSS == ~(X \in down /\ HasReassertS({X, C}))

==============================================================================
