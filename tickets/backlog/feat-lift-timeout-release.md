description: When a majority of a lift's voters never votes, the participants' conditional chits stay pending and their lift capacity stays held. Accept this as the protocol's known limit, minimise it by voter choice, and record two remedies — a unilateral "unreserve" (a single-chit relaxation of a party's own trading variables) and the "repair lift" by which the innocent part of the route secedes. Low priority; promote when stuck lifts become a real problem.
prereq: feat-schema-lift-chits, tallynet-formal-leading-mix
files: packages/taleus-core/schema/draft1.qsql, packages/tallynet/docs/design.md, contracts/
----

> **Premise outdated (2026-12-09).** This ticket assumes settlement by a voter majority and treats a silent
> majority as an unfixable limit. The settlement redesign moved away from that: the leading candidate is "payee
> decides + timeout releases agreed between tally partners + recovery from proven double signatures"
> ([`formal/findings/summary.md`](../../packages/tallynet/formal/findings/summary.md) § Where we stand;
> [`lift-rules.md`](../../packages/tallynet/docs/lift-rules.md)). Rewrite once the developer adopts a design;
> secession moved to `tallynet-formal-untested-settlement-ideas`.

## The limit (accepted)

A lift settles when a strict majority of its voters signs commit (or no-commit). Incomplete promise sets void
at the deadline, and a silent minority of voters is outvoted (tallynet design.md principles 3 and 5; § 6.5
deadline void). What remains is the case where a **majority of voters never votes** — dishonest, or cut off by
events they can't control. Then no participant can resolve its chit: a commit majority might exist that it
simply hasn't seen, so declaring the lift void could split the route (some edges committed, others voided).

This cannot be fixed inside the protocol. Vesting the decision in a voter majority means trusting that
majority. A long partition is handled the same way: chits stay provisional until contact is restored, by any
channel (even a record carried on a USB stick). Each party sets its own policy; there is no global rule.

**Minimise it by voter choice.** Choose voter sets whose majority is unlikely to go silent: always-online
voters (a party's own taleus-node, a well-known connector). The simulator's availability and voter-role
properties measure how often a silent majority actually happens.

Facts any remedy must respect (from the TallyNet timeout work):

- A protocol-produced void is always globally safe: either a no-promise before the promise set completed (no
  commit can bind an incomplete set) or a voter-majority no-commit (mutually exclusive with a commit majority).
  With such evidence a party just releases — none of the below is needed.
- Transaction-code expiry does **not** invalidate a commit signature already cast. A commit majority signed
  before expiry can surface and settle the lift long after the deadline. So nothing below may claim "this
  lift voided".

## Remedy 1: unreserve

What freezes is the lift capacity each party holds for the stuck chit, not the lift's outcome. After the
deadline plus a margin larger than plausible clock skew, a party may **stop holding lift capacity for this
chit**:

- The chit stays on record, unresolved. If a commit record later arrives, either partner records it as
  usual — every edge still settles alike, so atomicity holds.
- The only cost is that a late commit may land after that capacity was used by other lifts, leaving the
  balance past the party's own `Bound` (trading variables, docs/trading-variables.md) for a while. It is a
  temporary, single-chit relaxation of the party's own trading variables. (A credit limit governs direct chits
  only, so it is not involved.)
- Unilateral: trading variables are each party's own policy, enforced by its own agent, and the risk falls on
  the party whose `Bound` is exceeded. The partner agreed to each lift separately and its own variables still
  protect its side. The tally contract states that a lift record presented after an unreserve remains binding.

## Remedy 2: the repair lift (innocents secede)

Unreserve frees capacity but leaves the lift open. The repair lift actually resolves it for everyone who is
still responsive.

**Shape.** Walk the stuck circuit. It splits into arcs of **deadbeats** (won't or can't act) and arcs of
**innocents** (reachable and willing). Take one innocent arc `I1 … In`, bounded by deadbeat neighbours `Dp`
(before `I1`) and `Dn` (after `In`).

- If the arc's internal edges committed on their own, every interior innocent would be square, but the two
  ends would not: one end would be ahead by the lift amount (it received on its inner edge but its edge to a
  deadbeat never settled) and the other would be short. Call them the **winner** and the **loser**.
- Find a new **linear lift from the winner to the loser** for that amount, by any route (it need not touch the
  original circuit).
- The arc's internal edges plus that repair route form a **new closed circuit** made only of responsive
  parties. Run it as an ordinary lift with its own voters, superseding the original chits on the arc's
  internal edges: each internal edge's two partners (both innocents) co-sign "the old chit is superseded by
  lift X". When it commits, the innocents are square and have seceded from the original lift.

**Why this is safe.** A tally entry matters only to its two partners, and on every superseded edge both
partners are innocents who signed the supersession, so they can agree to disregard a late commit of the old
lift on that edge. The edges they cannot speak for — the two boundary edges `Dp–I1` and `In–Dn`, and the
deadbeat arc's own edges — keep their pending chits.

**If the deadbeats later commit.** The old commit settles the deadbeat arc and the two boundary edges. The
deadbeat arc is consistent among itself. On the boundary, the original winner and loser swap roles: each now
holds a one-sided movement against its deadbeat partner. That harm lands only on direct partners of
deadbeats, which is exactly the containment principle (principle 5: a byzantine actor hurts itself and its
direct partners, never remote parties). Either side can cure its remainder the same way, with a linear lift
from its new winner to its new loser. If the deadbeats void instead, everything is already clean.

**Secession by unanimous minority.** The innocent arc — including its two end nodes — secedes only by
unanimous agreement of its members. Having seceded it may either **void** its part (the internal edges release
by mutual supersession) or **complete** it (when a suitable linear completion path from winner to loser
exists). Either way, the arc's two end nodes are now **responsible to each other**: if the original lift is
later found to have committed, one of them owes the other, and the chain of tally contracts along the repair
route binds them to complete the healing linear lift (or compensate by other means). The tally contract text
must say so.

**Several arcs.** Scattered deadbeats leave several innocent arcs; each repairs independently with its own
repair lift.

**Open questions (design before building):**

- Who organises the secession? The arc is contiguous and reachable, so a member (naturally the originator,
  if it is innocent) can walk it. Each node knows only its neighbours, so "who is a deadbeat" is a
  neighbour-observed fact; it must be evidence-backed (attributable, per principle 5), not hearsay.
- The supersession record's exact form on the tally (a chit referencing both the old transaction code and
  the repair lift's), and the schema check that both partners signed it.
- When it may start: after the deadline plus the skew margin, as for unreserve.
- Whether a repair route can usually be found (capacity in the right direction); the simulator can measure
  this.

## Prove it first

Before building either remedy, model the lift's breakage modes formally (`tallynet-lift-formal-model`): prove
that the **only** way a lift can stay unresolved is a voter majority that neither commits nor voids, then model
secession by a cooperative minority on top of that.

## Not urgent

Nothing in the lift-chit schema is wrong without this. Promote when stuck lifts from silent voter majorities
become a real operational concern. Remedy 1 is small (agent policy plus contract text); Remedy 2 is a
design project on its own.
