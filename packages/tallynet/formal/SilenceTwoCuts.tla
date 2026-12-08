----------------------------- MODULE SilenceTwoCuts -----------------------------
(***************************************************************************)
(* PERMANENT SILENCE, TWO breaks with an honest party between them         *)
(* (13.48952, the C5 containment claim at the value layer): linear lift    *)
(* <<A, X1, B, X2, C, D>> (payer A, payee D), payee-decides base           *)
(* (Voters = {D}, 1/1, commit-wins), everyone honest,                      *)
(* Crashed = {X1, X2}.  B sits strictly between the two silences: once     *)
(* both are down, B's only message peers are gone — unlike the single      *)
(* break (SilenceStrand, where the payee->payer closing link keeps the     *)
(* honest remainder connected and every stranding heals), B can be cut     *)
(* off from the commit set FOREVER.  This is the smallest route carrying   *)
(* a tally remote from every silence ({C,D} — RemoteEdgesTC, pinned        *)
(* non-empty by the ASSUME below, the N>=5 non-vacuity trap), so the       *)
(* containment claims here do not pass vacuously.                          *)
(*                                                                         *)
(* WHO IS SHORT (C4/C5, confirmed by run):                                 *)
(*   - B can be left short EXACTLY one unit, permanently.  The witness     *)
(*     state (both silences down, B's give on {B,X2} ratified, B's receive *)
(*     on {X1,B} not, and no in-flight message able to bring B the         *)
(*     deciding vote) is ProbeNoIsolatedShortTC's violation — produced by  *)
(*     the restricted witness module SilenceTwoCutsWitness.tla (as         *)
(*     ProbeNoIsolatedShortW), sound by step-inclusion; a uniform sim over *)
(*     the full action set does NOT reach the deep relay ordering.  The    *)
(*     shape is forced: B is short ONLY via that one-sided ratification    *)
(*     (IsolatedShortShapeTC), and only its silent partner X2's own        *)
(*     legitimate Finalize can produce it (IsolatedShortByPartnerTC — B's  *)
(*     own finalisation writes BOTH its tallies atomically, so B never     *)
(*     signs itself short).  Nobody ever loses more than one unit          *)
(*     (OneUnitFloorTC).                                                   *)
(*   - The harm does NOT leap past a silence: D — the one party outside    *)
(*     every silence's direct neighbourhood — is never below even in ANY   *)
(*     reachable state (RemotePartyNeverShortTC), and the remote tally     *)
(*     {C,D} never ends inconsistent with an honest endpoint's lock        *)
(*     (EdgeContainmentTC).  A, on the reversed payer run, never goes      *)
(*     below its committed intention of -1 (OneUnitFloorTC covers it).     *)
(*   - C's transient stranding (CutPartnerShortShapeTC) heals exactly as   *)
(*     in SilenceStrand: C's live peer D re-delivers the set.              *)
(*   - The silent parties end even at full ratification                    *)
(*     (SilentEvenAtDoneTC); in the permanent-cut ending the displaced     *)
(*     unit sits as a WINDFALL at the payer-side silence X1 (+1, paid by   *)
(*     A and never passing it on) — B's loss and X1's gain are the two     *)
(*     faces of the one stuck unit (prose + witness trace; the balances    *)
(*     are readable off the probe's violation state).                      *)
(*                                                                         *)
(* H1 NOTE (for the overlift sibling): B cannot even run its own timeout   *)
(* on {B,X2} until {X1,B} is reversed (WaveReached), and {X1,B}'s giver    *)
(* is the silence X1 — so an isolated party's reserved capacity stays      *)
(* locked unless the wave arrived before the cut.  Value-inert here        *)
(* (reverse chits move no value), but it prices the capacity layer.        *)
(*                                                                         *)
(* NO ExploreFrontier.  N = 6 is state-heavy: bounded BFS chunk +          *)
(* -simulate only (said plainly: no exhaustive leg).  Run from             *)
(* packages/tallynet/formal/:                                              *)
(*   ./bin/tlc -fpmem 0.5 -metadir /var/tmp/tlc/<run> SilenceTwoCuts.tla   *)
(* (+ -simulate -depth 80 for the simulation sweep).                       *)
(***************************************************************************)

EXTENDS Silence, Integers, TLC

CONSTANTS A, X1, B, X2, C, D

CyclesValue    == {}
PolylinesValue == { <<A, X1, B, X2, C, D>> }
VotersValue    == {D}              \* the payee is the ONLY voter
ByzantineValue == {}
CrashedValue   == {X1, X2}         \* both middles MAY go permanently dark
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

(* Pin the linear-route shape: five tally edges, closing link <<D, A>> is
   message-only. *)
ASSUME TallyEdges = {{A, X1}, {X1, B}, {B, X2}, {X2, C}, {C, D}}

(* The tallies remote from every silence (no silent endpoint).  Settlement's
   byzantine-anchored RemoteEdges is useless here (Byzantine = {} makes it
   ALL edges); this is its silence analogue.  Pinned NON-EMPTY so the
   containment claims below are not vacuous (the N>=5 trap: on shorter
   routes every tally touches a silence). *)
RemoteEdgesTC == { e \in TallyEdges : \A n \in e : n \notin Crashed }

ASSUME RemoteEdgesTC = {{C, D}}    \* # {} — non-vacuity of the containment claims

(* No equivocation is ever produced: every reverse chit is a timeout chit. *)
GeometryInvTC == ReversibleEdges = {}

(* Wave order payer -> payee; with ReverseByGiverS this is "the wave stops
   at each silence": a reverse past X1 (resp. X2) needs that node's own
   signature, so it exists only in schedules where it acted before dark. *)
WaveOrderedTC ==
    /\ recov[{X1, B}] => recov[{A, X1}]
    /\ recov[{B, X2}] => recov[{X1, B}]
    /\ recov[{X2, C}] => recov[{B, X2}]
    /\ recov[{C, D}]  => recov[{X2, C}]

(* Nobody — honest or silent — ever loses more than ONE unit (each party
   gives on at most one tally of a one-unit lift); the payer's -1 IS its
   committed intention. *)
OneUnitFloorTC == \A n \in Nodes : BalS(n) >= -1

(* THE NO-LEAP CLAIM (C5): D, the only party outside every silence's direct
   neighbourhood, is never below even in ANY reachable state — not just at
   settlement.  Harm from the two silences never reaches past C. *)
RemotePartyNeverShortTC == BalS(D) >= 0

(* C5 at the shared-record layer, over the silence-remote tallies only:
   once the remote tally is settled and an honest endpoint has locked, they
   agree (EdgeAtomicity restricted to RemoteEdgesTC, so a violation names
   the remote tally the harm reached). *)
EdgeContainmentTC ==
    \A e \in RemoteEdgesTC : \A n \in e :
        (n \in Honest /\ edge[e] # "pending" /\ decision[n] # "pending")
            => edge[e] = decision[n]

(* B — the honest party between the silences — is short ONLY in the
   one-sided shape: its give toward the payee ratified, its receive from
   the payer side not.  (Its own Finalize writes both tallies atomically,
   so the shape needs a partner's hand — see the next invariant.) *)
IsolatedShortShapeTC ==
    BalS(B) = -1 => (RuleEffectS({B, X2}) /\ ~RuleEffectS({X1, B}))

(* ...and that hand is the silent partner's own legitimate ratification:
   every commit entry on {B,X2} in a B-short state is signed by X2.  B
   never signs itself short, and no third party can write B's tallies. *)
IsolatedShortByPartnerTC ==
    BalS(B) = -1 =>
        \A i \in DOMAIN ledger[{B, X2}] :
            ledger[{B, X2}][i].kind \in {"orig", "reassert"}
                => ledger[{B, X2}][i].by = X2

(* C's stranding (the SilenceStrand shape, here against X2) — same
   one-sided geometry, transient for the same reason (C's peer D lives). *)
CutPartnerShortShapeTC ==
    BalS(C) = -1 => (RuleEffectS({C, D}) /\ ~RuleEffectS({X2, C}))

(* At full ratification the silent parties end even — silence costs
   capacity (H1), never chit-layer value, even with two breaks. *)
SilentEvenAtDoneTC == WaveDone => (BalS(X1) = 0 /\ BalS(X2) = 0)

--------------------------------------------------------------------------------
(* Vacuity probe (deliberately FALSE; the VIOLATION is the permanent-loss   *)
(* witness).  NOTE: a uniform -simulate over the full SNext action set does  *)
(* NOT reach the deep relay ordering (~40 M states / ~700 k traces found     *)
(* nothing, and bounded BFS stalls below the depth-~24 witness).  The        *)
(* witness is produced instead by the restricted module                      *)
(* SilenceTwoCutsWitness.tla (ProbeNoIsolatedShortW) — sound by              *)
(* step-inclusion; see that module's header.  ProbeNoIsolatedShortTC is kept *)
(* here as the SSpec-level statement of the claim the witness demonstrates.  *)
--------------------------------------------------------------------------------

(* Everything B can ever come to hold: its held set plus every signature
   still in flight TO it.  Once both silences are down nobody else can
   address B (its only message peers are X1 and X2), so this set is B's
   whole future knowledge. *)
ReachableByB ==
    held[B] \cup UNION { m.sigs : m \in { mm \in BagToSet(net) : mm.to = B } }

(* THE PERMANENT WHO-IS-SHORT WITNESS (C4/C5): both silences down, B short
   one unit, and nothing B holds or will ever receive classifies commit —
   so B can never finalise {X1,B} itself and no one else can either: the
   -1 is forever.  The violating state is the frozen-wave shape of 13.4892
   reached through honest silence instead of a byzantine freeze. *)
ProbeNoIsolatedShortTC ==
    ~(/\ X1 \in down
      /\ X2 \in down
      /\ BalS(B) = -1
      /\ Classify(ReachableByB) # "commit")

==============================================================================
