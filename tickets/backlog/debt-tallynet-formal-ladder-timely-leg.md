description: Check that a payment whose participants all stay online and follow the rules completes by itself, so the human escalation steps are never needed in the normal case — this needs a small extension to the "everyone keeps their duties" model that two tickets have now deferred.
files: packages/tallynet/formal/LocalMixTimely.tla, packages/tallynet/formal/Local.tla, packages/tallynet/formal/findings/escalation-ladder.md
----

## What this is

The kept-duties (timely) leg of the escalation-ladder study, deferred by the runs ticket (13.681) and again
by the attacks ticket (13.682) — both deferrals explicit, with the argument carried in
`findings/escalation-ladder.md` § "Kept-duties (timely) leg — deferred again".

The claim to measure: **with every participant live, duties kept and delivery bounded, the seal completes by
itself (rung 1) and the escalation ladder is never needed** — the human rungs only matter when someone goes
dark or refuses.

## Why it would not fit the attack ticket

Extending `LocalMixTimely.tla`'s restriction wrappers (`TNextU`) with the ladder actions is not plumbing:

- `LocalMixTimely` is a base-(ii) module (release armed, no seal). A ladder leg needs it re-based to
  base (i) with `FormalSeal` and `Ladder` armed.
- The duty set has **no seal duty**: seal signatures travel their own channel (`snet`), which the
  forward-promptly duty (`SyncedT`) never covers — so "a duty-kept lift is sealed by the clock horizon" is
  not expressible without designing a new duty (seal promptly once the full proof is held, and forward seal
  signatures before the clock moves). That is model design, not wrapper extension.

## What the leg should produce

- A `TNextSL` wrapper (restriction-only soundness: every disjunct implies an `LNext` disjunct) adding the
  seal actions, a seal duty in `TickT`'s style, and optionally the ladder actions.
- The green: at the horizon, with everyone live and duties kept, the lift is sealed (no escalation needed).
- The already-known nuance to confirm, not rediscover: the repair roll call is AVAILABLE mid-flight even on
  a healthy lift (`SignRepair` gates only on holding an unsealed own chit — the 4-state witness) — harmless,
  since a roll call decides nothing by itself.

The argument carried meanwhile (cite, then replace with the measurement): under kept duties the record
commits before any deadline (13.603 greens) and gossip delivers the full proof to every live participant, so
`SignSeal` is enabled everywhere and rung 1 completes the lift; rung 2 facts are untimed human licences
nothing forces.
