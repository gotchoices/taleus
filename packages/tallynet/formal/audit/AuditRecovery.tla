------------------------------- MODULE AuditRecovery -------------------------------
(* Independent audit model: recovery by the offender's position.           *)
(* Nodes 1..N in value order (1 = payer). Edge i: giver i, receiver i+1    *)
(* (ring: edge N delivers to 1). All promises assumed given. Delivery is   *)
(* "any signature may reach anyone, any time, or never"; nobody is ever    *)
(* obliged to act, so every prefix is also a crash/partition.              *)
EXTENDS Integers, FiniteSets
CONSTANTS N, Ring, Voters, Byz, Need,
  Carry,      \* a chit written on a tally shows its proof to the partner
  GlobalView, \* TRUE = tess's rule: boundary from double votes ANYWHERE
  Pivotal,    \* TRUE = proof counts only if the offender's C is pivotal in view
  Recover     \* FALSE = commit-wins only
Nodes == 1..N
Edges == IF Ring THEN 1..N ELSE 1..(N-1)
Honest == Nodes \ Byz
Rcv(e) == IF e = N THEN 1 ELSE e + 1
Sigs == Voters \X {"C","NC"}
VARIABLES signed, held, good, rev
vars == <<signed, held, good, rev>>
Init == /\ signed = {} /\ held = [n \in Nodes |-> {}]
        /\ good = [e \in Edges |-> FALSE] /\ rev = [e \in Edges |-> FALSE]
K(n) == IF n \in Byz THEN signed ELSE held[n]  \* cheaters know every signature
Cs(H) == {v \in Voters : <<v,"C">> \in H}
Eq(H) == {v \in Voters : <<v,"C">> \in H /\ <<v,"NC">> \in H}
Commit(H) == Cardinality(Cs(H)) >= Need
BPos(x) == IF Ring /\ x = 1 THEN N + 1 ELSE x
Proof(H) == IF Pivotal THEN {x \in Eq(H) : Cardinality(Cs(H) \ {x}) < Need} ELSE Eq(H)
(* may holder of H reverse edge e? *)
May(H, e) == /\ Recover /\ Proof(H) # {}
             /\ \E x \in (IF GlobalView THEN Eq(signed) ELSE Proof(H)) : e + 1 <= BPos(x)
\* an honest voter signs one face, either one (races over-approximated)
Sign(v, f) == /\ <<v,f>> \notin signed
              /\ v \in Honest => \A g \in {"C","NC"} : <<v,g>> \notin signed
              /\ signed' = signed \cup {<<v,f>>}
              /\ held' = IF v \in Byz THEN held ELSE [held EXCEPT ![v] = @ \cup {<<v,f>>}]
              /\ UNCHANGED <<good, rev>>
Learn(n, s) == /\ n \in Honest /\ s \in signed \ held[n]
               /\ held' = [held EXCEPT ![n] = @ \cup {s}]
               /\ UNCHANGED <<signed, good, rev>>
Other(n, e) == IF n = e THEN Rcv(e) ELSE e
Show(n, e, S) == IF Carry /\ Other(n,e) \in Honest THEN [held EXCEPT ![Other(n,e)] = @ \cup S] ELSE held
Ends(e) == {e, Rcv(e)}
Record(n, e) == /\ n \in Ends(e) /\ ~good[e] /\ Commit(K(n))
                /\ good' = [good EXCEPT ![e] = TRUE]
                /\ \E Q \in SUBSET Cs(K(n)) : Cardinality(Q) = Need
                     /\ held' = Show(n, e, {<<v,"C">> : v \in Q})
                /\ UNCHANGED <<signed, rev>>
\* honest: only the giver reverses (self-interest). byzantine: either end.
Reverse(n, e) == /\ n \in Ends(e) /\ (n \in Honest => n = e)
                 /\ ~rev[e] /\ May(K(n), e)
                 /\ rev' = [rev EXCEPT ![e] = TRUE]
                 /\ \E x \in Proof(K(n)) :
                      /\ GlobalView \/ e + 1 <= BPos(x)
                      /\ held' = Show(n, e, {<<x,"C">>, <<x,"NC">>})
                 /\ UNCHANGED <<signed, good>>
Next == \/ \E v \in Voters, f \in {"C","NC"} : Sign(v, f)
        \/ \E n \in Nodes, s \in Sigs : Learn(n, s)
        \/ \E n \in Nodes, e \in Edges : Record(n, e) \/ Reverse(n, e)
Spec == Init /\ [][Next]_vars
Live(e) == good[e] /\ ~rev[e]
Got(n)  == Cardinality({e \in Edges : Rcv(e) = n /\ Live(e)})
Gave(n) == Cardinality({e \in Edges : e = n /\ Live(e)})
Bal(n) == Got(n) - Gave(n)
Floor(n) == IF ~Ring /\ n = 1 THEN -1 ELSE 0
\* n alone, now, with evidence in hand, can improve its own balance
CanFix(n) == \/ \E e \in Edges : Rcv(e) = n /\ ~good[e] /\ ~rev[e] /\ Commit(K(n))
             \/ \E e \in Edges : e = n /\ Live(e) /\ May(K(n), e)
NeverStuckShort == \A n \in Honest : Bal(n) >= Floor(n) \/ CanFix(n)
\* honest payer has paid => honest payee is paid or can collect alone
PaidArrives == (~Ring /\ 1 \in Honest /\ N \in Honest /\ Bal(1) = -1)
                  => (Bal(N) = 1 \/ CanFix(N))
ByzGain == LET RECURSIVE S(_)
               S(T) == IF T = {} THEN 0 ELSE LET b == CHOOSE b \in T : TRUE IN Bal(b) + S(T \ {b})
           IN S(Byz)
\* probes (must be violated)
PNoRev2 == ~(\E e, f \in Edges : e # f /\ rev[e] /\ rev[f] /\ good[e] /\ good[f])
PNoShort == \A n \in Honest : Bal(n) >= Floor(n)
=============================================================================
