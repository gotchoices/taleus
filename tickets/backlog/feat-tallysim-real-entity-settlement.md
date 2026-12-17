description: Let the simulator's full-fidelity entity (the one that keeps real signed tally records) settle lifts through TallyNet's new settlement node, not only the fast in-memory entity.
prereq: tallysim-settlement-scenario
architecture: packages/tallynet/docs/integration.md
files: packages/tallysim/src/sim/real-entity.ts, packages/tallysim/src/world/capability.ts, packages/tallysim/src/sim/settlement-host.ts
tradeoffs: The fast entity is enough for the rule-set comparison; the real entity's value is record fidelity, which may be better spent once taleus-core itself migrates to the settlement node and its record shape is known.
----

After `tallysim-settlement-scenario`, only the fast entity declares the `settlement` capability. The real entity
(`sim/real-entity.ts`) books by reading legacy consensus `TrxRecord`s (`book()` finalizes each tally from the
committed record's edges), which the settlement path never produces: settlement outcomes come from the status
API and the recording hold's per-tally releases.

Expected: the real entity declares `settlement` and books a settled lift into its signed tally records from
what the settlement node yields (proof facts / per-tally release), matching the fast entity's balances on the
same seed (the existing real-vs-fast parity checks extend to the settlement path).

Open shape question for whoever plans it: what the real entity's record of a settled lift is — this likely
follows whatever record `taleus-core` adopts when it migrates to `SettlementNode`, so plan it after or with that
migration.
