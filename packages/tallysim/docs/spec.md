# TallySim functional spec

What the simulator does, from the user's side. How it is built: [design.md](design.md). The viewer that shows it: [tallysim-viewer design](../../tallysim-viewer/docs/design.md).

## Purpose

TallySim answers one question: **how complex must a tally network become before payments usually succeed, and what breaks them?** "Breaks" covers shape (too few or badly placed tallies), capacity (credit used up or stuck on the wrong side), behaviour (how people earn and spend), timing (people offline, slow links, deadlines) and bad actors.

It serves two kinds of study:

- **Trends**: a population trades for a long simulated time; we watch success rates, capacity and balances evolve.
- **Mechanics**: one payment, slowed down or stepped, to see exactly what the protocol does and why it succeeds or fails.

## What is real, what is simulated

A real tally network has two parts per participant: the **entity** (`taleus-core`: its tallies, credit terms, lift policy and the schema checks each tally enforces) and the **protocol** (`tallynet`: finding routes and running lifts). The simulator runs both as production code and simulates only the world around them.

**Real:**
- `tallynet`, unchanged, for every entity.
- The entity, behind one interface with two interchangeable implementations, chosen per run:
  - **real**: `taleus-core`'s own lift code, its tallies real-schema tallies in an in-memory store, real lift policy and real schema checks. Each tally is one shared record both partners write to (an in-process stand-in for a Sereus two-member strand), every lift step a record on it, so either partner can complete a lift on it and an absent partner finds it settled on return.
  - **fast**: a deliberately dumbed-down entity (fixed capacity per tally, default policy, no store) for large networks. It declares which questions it can answer (route existence, capacity, discovery reach and cost, plus cooperative commit and network-conditions degradation on smaller networks) and refuses a scenario that needs more (trading, bad actors, deadbeats, non-default voting) rather than growing features to fit.

**Simulated:**
- building the population and its tallies (§ Population);
- giving each entity its keys, settings and policy at birth;
- the transport between entities (latency, loss, partitions, contact points), over either of two media: messages between nodes, or records on the tallies two partners share — the way Taleus runs a lift, each step a record a partner takes up when it arrives;
- the clock;
- who is online when;
- starting activity (§ Activity) and injecting faults (§ Bad actors);
- observing and measuring (§ Measuring).

The simulator contains no lift, tally or policy logic of its own. Every decision an entity makes at runtime is made by the entity from what it holds; the simulator may set up and watch, never decide for it. A standing cross-check runs small networks with both entity implementations and confirms the fast one agrees wherever it claims to.

## Population

### Properties

An entity is a set of property values: a number for how much of each property it has. Any kind of entity is a combination of values. The list is expandable; a new property takes a neutral default, so setups that omit it still run.

| Property | Meaning |
|---|---|
| connectedness | how many tallies it holds |
| reach | whether its partners are local (clustered) or spread across the network |
| credit given | credit limit it extends to partners |
| credit taken | credit limit partners extend to it |
| income | how much it earns per period |
| income pattern | steady (salary, pension) or lumpy (sales, contracts); and the period |
| spending | how much it spends per period, and on what profiles |
| repeat share | share of its spending that goes to the same payees each time (its tally partners, like a regular store) rather than to a different payee each time (like one-off marketplace sellers, usually reached by a lift) |
| payment size | typical size of one payment, and its spread |
| saving | share of income it holds back |
| timing | spends before earning (runs on credit) or earns before spending (runs on debit) |
| clearing | when it starts a circular lift of its own (it holds value on one tally it would rather have on another), whether it joins others' lifts, and the margin it asks to relay |
| availability | share of the time it is online, and its pattern (always-on agent, daytime, rarely) |
| voter role | whether it votes on its own lifts, whom it nominates, whether others nominate it |
| protocol settings | limits, deadlines, voter sets it accepts |
| hostility | none, or a bad-actor behaviour (§ Bad actors) |

### Profiles

A **profile** is a named kind of entity. It gives a range for each property and its **partner preferences**: which profiles its tallies are with, how many, and in which direction value usually flows. Entities draw their values from their profile's ranges, so traits that go together stay together (a retailer is well connected *and* has lumpy income).

Starting set (expandable; finer grain added when a question needs it):

| Profile | Sketch |
|---|---|
| worker | salary from one or two employers; spends at retailers and professionals; few tallies |
| employer | pays workers; sells to retailers or the public; buys from suppliers; many tallies |
| retailer | sells to workers, retirees, students; buys from suppliers; many small tallies |
| supplier | sells to retailers and employers; few, large tallies |
| professional | self-employed service; lumpy income from many clients |
| executive | high income, high credit, few tallies; spends broadly |
| retiree | steady pension income, low spending, saves; rarely online |
| student | low income, spends before earning, small credit |
| connector | a hub (community bank, cooperative, exchange): very many tallies, always online, voter for others |

The connector profile is how **mega connectors** appear: their share of the population is set by the mix, and their size by their connectedness range.

### Populations

A **population** is a size plus a profile mix (e.g. 60% worker, 8% employer, 10% retailer, 2% supplier, 5% professional, 3% executive, 10% retiree, 1.5% student, 0.5% connector). The generator places entities and wires tallies to satisfy partner preferences. When preferences can't all be met (too few employers for the workers), it reports the shortfall rather than inventing tallies.

Money must flow in a circle for an economy to run: workers are paid by employers, spend at retailers, who pay suppliers, who are paid back by employers. The generator reports a mix whose flows don't close (one profile only pays, nobody pays it), because such a population drains and stops.

Profiles and populations are text files, edited by hand. The UI picks a population file and shows its mix; it does not edit profiles.

A plain synthetic network (line, ring, grid, random, scale-free, with uniform properties) stays available for protocol tests that don't care about the economy.

## Activity

- **Payments.** "A pays B amount X", as a linear lift; or a circular (clearing) lift through A. Started by the simulator on A's behalf; A's own software chooses the route.
- **Trading.** In a long run each entity earns, spends, saves and joins clearing by its property values, period after period. Balances build up and drain, and the network is tested in the states it actually reaches, not only fresh.
- **Clearing.** There is no global clearing policy. Any entity may start a circular lift when it holds value on one tally it would rather have on another; each entity's own clearing values decide when. Everyone on the loop earns a small relay margin, so entities join a lift that looks viable. Well-known entities may get theirs accepted more easily, since others readily accept the voters they propose. Measuring how much the network clears itself is one of the trend questions.
- **Settling outside the network.** A debt does not linger just because no lift can clear it: under its tally's terms the creditor can call it due and be paid by other means (money, goods, services). The network is useful without clearing to zero; the simulator counts such settlements rather than treating them as failure.

## Bad actors

Each bad actor is a real entity with a hostile setting, or real code behind a wrapper that alters its messages. It comes from its profile's hostility property or is injected during a run.

| Behaviour | What it does |
|---|---|
| refuser | won't promise its part of a lift |
| non-relayer | promises but never passes records on |
| deadbeat | promises, then goes offline until after the deadline |
| silent / slow | stops answering, or answers late |
| no-voter | as a voter, always votes void |
| equivocator | as a voter, signs both commit and void |
| forger | sends records with signatures that don't verify |
| flooder | sends floods of queries or records |
| false advertiser | claims capacity it won't honour |

The protocol's goal (tallynet design, principle 5) is that a bad actor hurts itself, perhaps its direct tally partners, never a remote party. The simulator measures exactly that (§ Measuring).

## Running

### Long run (macro)

The world runs for a long simulated time: weeks to years of trading. It runs as fast as the machine allows, with a progress readout. The output is trends over time:

- payment success rate, and success given a route existed (a payment with no route is paid outside the network, and counted as such);
- capacity in use, capacity stranded on the wrong side, and how much clearing recovers;
- how much debt the network clears itself, and how much is called due and settled outside it;
- balances by profile;
- where the network clogs (tallies that are always full);
- the effect of bad actors over time.

### One transaction (micro)

The world is **paused**: no background activity; the clock moves only for the payment under study. The user stands in for the originator's choices:

1. Pick a payer, a recipient and an amount.
2. Search. The search spreads outward; each entity it reaches is shaded by its hop distance from the payer.
3. The found paths are listed with their capacity, hop count and voters. Selecting one highlights it on the graph.
4. Proceed with the selected path. Watch promises, votes and settlement hop by hop, at any speed or one message at a time.
5. At any step, inject a fault (take an entity offline, make one refuse or equivocate) and watch the outcome change.

### Freeze, inspect, resume

A long run can stop at any point and hand its current state to micro mode, so one payment can be studied on a network shaped by trading. The micro payment runs on a copy; the long run can resume unaffected.

## Control

The simulator is a **service**: a host process holds the world and accepts one command set (load or save a setup, network or state; generate; start a payment; search; choose a path; step; inject or remove a fault; run, freeze, resume; query metrics). Every client speaks that command set:

- **agents**, through MCP;
- the **CLI**, for scripted runs and experiments;
- the **viewer**, in a browser, connected live: it shows the world and sends the user's clicks as the same commands.

A generate or load also names the **medium** — messages between nodes, or records on the tallies two partners share — and the **participant model** the setup runs on: the real `taleus-core` entity (on the record medium, where it answers bad-actor faults — refuse, non-relay, silent, deadbeat) or a fast stand-in for large networks (on either medium, answering the same faults on records). The choice is per setup, so one service process can run some networks real and others fast, and it is recorded with the run so a replay or re-run rebuilds the same kind.

With no viewer attached the service runs **headless**; opening the viewer shows the run as it happens, whoever is driving. Agent and user may both send commands to the same world; the event log names who issued each one. If shared driving proves confusing, an explicit mode (local or remote) says who is in control.

The simulation core stays platform-neutral; the service is a thin host around it (a Node package providing MCP and the viewer connection). The service reads setups, profiles and states from disk, so files may reference each other: a setup may name a **population file** instead of a generator recipe, and the host resolves it — the population from `populations/`, each profile its mix names from `profiles/<name>.json`, every path confined to the configured root — validates it (§ Population), and refuses the setup with plain-language messages if it is invalid, before any world is built. A population whose flows do not close or whose preferences cannot all be wired still loads; the host reports it rather than failing. The viewer can still open a saved output with no service, for replay only (samples, a public demo); anything live needs the service.

## Saving and replay

Named, reusable things:

- a **setup**: population (profiles and mix), settings and seeds; small, readable, hand-editable;
- a **network**: the generated entities and tallies at birth;
- a **state**: a snapshot of a running world (balances, pending lifts, who is online), from a long run or a micro step;
- a run's **output**: its metrics and trace.

Saved networks and states need not load after the code changes; a setup regenerates them.

**Replay with changes.** Any scenario re-runs exactly from its setup or state. Change one setting (a policy, a fault, a profile, the mix) and run again on the same network with the same payments. Save both outputs and compare them outside the simulator; there is no comparison UI.

## Measuring

- **Against ground truth.** A whole-graph search (the oracle) says what was possible; the run says what the protocol achieved. Every success figure is reported against it.
- **Cost.** Time from request to settlement; messages and signatures spent; entities reached.
- **Held credit.** Credit tied up in pending lifts, and for how long.
- **Records.** Tallies recorded vs left pending, and for each pending tally whether a cooperating partner could have completed it (a protocol failure) or both partners were absent.
- **Containment.** For each bad actor, harm to others by hop distance (0 = the actor, 1 = a direct partner, 2+ = remote) and by kind (value lost, credit held, effort wasted). Pass: no loss at distance 2 or more, except where a majority of voters colluded.
- **By profile.** Every figure can be split by profile (do retirees' payments fail more than workers'?).

**Experiments.** An experiment is a setup plus one or two settings to sweep, run over several seeds. Its outputs are checked in and regenerate byte-identically, so a code change that moves the numbers is visible.

## Viewing

- **Watchable.** Every run, in either mode, can emit a trace the viewer replays. Micro mode drives the viewer live.
- **Large graphs.** Zoom, pan and focus on a neighbourhood; ways to read thousand-entity networks (3D, a magnifying lens) are planned.
- **Intuitive.** A first-time user can load a sample, run it and understand what they see without reading docs: plain labels, a visible next step, and the common tasks (load a setup or state, run, pause, step, pick payer and recipient, choose a path, save) one or two clicks away. Colours and shading mean one thing each and carry a legend.

## Not in scope

- Multiple currencies (planned; a currency becomes an entity property and tallies gain a denomination).
- Real networking or real Sereus strands; those belong to the Taleus-level integration tests. Later, a real device (a phone running the Taleus app) may join a simulated world as one entity through a gateway on the same transport and shared-tally seams, so a payment made in the app paints in the viewer.
- A comparison UI; outputs are compared outside.
- **Distributed simulation** (several servers, each running part of the population). Not built, but kept possible by these rules: entities interact only through the transport and the shared-tally store; all timing goes through one scheduler; commands address entities by id; metrics are per-entity counters that sum; events are ordered deterministically (time, sender, sequence). Then entities can be split across workers or servers under a coordinator that keeps the command API, the oracle and generation, with cross-server time kept safe by a lookahead bounded by the smallest cross-server delay. The test: one server and several produce byte-identical output.
