# Taleus Documentation

Taleus is a reboot of [MyCHIPs](https://github.com/gotchoices/mychips) on the [Sereus](https://sereus.org)
platform: private credit relationships (**tallies**) as two-party shared databases, with value cleared
around the credit graph by cooperative **lift** transactions.

## Start here

- **[architecture.md](architecture.md)** — the canonical system overview. Read it before any non-trivial
  work: the stack, tally-as-a-strand, formation, the schema/integrity model, portfolio, denominations,
  lifts, and the client app.

## Topic deep-dives

These expand single areas that architecture.md summarizes. Each is timeless (describes the intended
system) and flags its own open questions.

- **[trading-variables.md](trading-variables.md)** — the two per-party sets (`Target/Bound/Reward/Clutch`),
  the balance number-line, and how lift/drop fees compose.
- **[denominations.md](denominations.md)** — quantifying an arbitrary unit of account: designator,
  integer sub-units, and the unit multiplier; the descriptor that carries a unit's *meaning*.
- **[formation.md](formation.md)** — how a tally comes into existence over a Sereus closed strand:
  one invitation key serving both layers, and why the tally cannot open until the strand is sealed.
- **[identity.md](identity.md)** — why a party's identity is local to one strand, why real-world
  identifiers are payload rather than protocol, and why Taleus manages signing keys that Sereus
  cannot rotate once a tally seals.
- **[tally-lifecycle.md](tally-lifecycle.md)** — the negotiation state machine (draft → offer → open →
  closing → closed) and the **rights invariant** that governs every state transition, plus the
  taxonomy of ways a tally can (and cannot) get wedged.
- **[lift-model.md](lift-model.md)** — the informal model of tallies and lifts: participants and voters,
  deciding majorities, how a result spreads, the rules for harm, the claims the lift formal model (TLA+)
  checks, and (provisionally) healing a broken lift.
- **[timestamps.md](timestamps.md)** — why every dated record carries a time its creator asserted and
  signed, what backdating and postdating can buy a byzantine party on a direct chit, and what bounds
  the damage.
- **[../packages/tallynet/docs/design.md](../packages/tallynet/docs/design.md)** — TallyNet, the in-repo port
  of ChipNet that runs lift discovery and commit; its boundary with `taleus-core` and the multi-denomination
  extension. Upstream assessment: [chipnet-review.md](../packages/tallynet/docs/chipnet-review.md). Status and development sequence: [STATUS.md](../packages/tallynet/docs/STATUS.md).
- **[../packages/tallynet/docs/lift-rules.md](../packages/tallynet/docs/lift-rules.md)** — the lift rule-set
  language (the per-lift settlement rules): design rationale, examples and the analysed designs. Its normative
  reference — every key, term, condition and encoding — is
  [rule-language.md](../packages/tallynet/docs/rule-language.md).
- **[../packages/tallynet/docs/nominator-liability.md](../packages/tallynet/docs/nominator-liability.md)** — nominator
  liability (research): the party that names a lift's voters bonds for them along the route tallies, making group
  voting available on long routes without a hub tier. Plain terms, mechanism, then formal and simulator evidence.
- **[../packages/tallysim/docs/spec.md](../packages/tallysim/docs/spec.md)** — TallySim functional spec: what the simulator does from the user's side (real taleus-core + tallynet, simulated world; profiles and populations; long-run and single-payment modes).
- **[../packages/tallysim/docs/design.md](../packages/tallysim/docs/design.md)** — TallySim, the platform-neutral
  tally-network simulator: seeded network generators, a whole-graph oracle (the routing ground truth), and an
  experiment runner that sweeps connectivity and records findings (e.g. how connected a network must be before
  payments usually route).
- **[../packages/tallysim-viewer/docs/design.md](../packages/tallysim-viewer/docs/design.md)** — TallySim Viewer,
  a static, server-less browser dev tool that draws a simulated tally network and animates a payment search
  spreading across it, lighting up the edges it explores and the routes it finds.
- **[concurrency-model.md](concurrency-model.md)** — why a signature-gated, insert-only schema stays safe
  on the Sereus/Optimystic substrate: the CRDT lens and the two load-bearing platform assumptions.

## Drafts (not settled)

Design intentions still under analysis; not yet timeless. See [`drafts/`](drafts/).

- **[drafts/credit-terms.md](drafts/credit-terms.md)** — roadmap from demand credit to rich instruments
  (interest, amortization, vesting). A gap carried over from MyCHIPs, not yet designed.

## Working state

- **[STATUS.md](STATUS.md)** — the live checklist: cross-repo (Sereus/Optimystic/Quereus) items Taleus
  depends on, docs still to write, and small open decisions. Not timeless — pruned as items land.
- **[../tickets/](../tickets/)** — discrete work items (tess). Design decisions and outstanding work live
  here, not in doc TODO sections.

## Legacy

- **[old/](old/)** — pre-Sereus prototype docs (bespoke bootstrap protocol, chunk negotiation). Reference
  only; superseded by Sereus strand formation. Do **not** treat as current design.

## Conventions

- **Docs are timeless** — they describe the intended system. Outstanding work goes in `tickets/`;
  in-progress/uncertain design goes in `drafts/` or `STATUS.md`, not in doc TODO sections.
- **Nomenclature stays MyCHIPs-compatible** where it carries over (stock/foil, chit, lift, tally,
  trading variables). Note the reframings: *stock/foil* are role labels on one shared record (Party S =
  expected creditor, Party F = expected debtor), **not** two database halves; and the lift protocol
  Taleus runs is **TallyNet** (Taleus's in-repo port of ChipNet).
