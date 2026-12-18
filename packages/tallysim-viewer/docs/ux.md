# TallySim Viewer UX

What the viewer looks like and how a person drives it. It serves the [TallySim functional spec](../../tallysim/docs/spec.md); how the viewer is built is in [design.md](design.md). Outstanding work lives in tickets; § Change list says how the current code maps onto this design.

> **Live runs need the simulation service** ([functional spec § Control](../../tallysim/docs/spec.md#control)): the viewer connects to it for anything live and sends the user's actions as service commands; with no service it opens saved outputs for replay only. Start the service with `yarn sim:server` (or `yarn sim` to start it and the viewer together); until it's reachable, the build panel and the connection light's tooltip say so and name that command. The viewer retries the connection every few seconds and goes live on its own, with no reload, once the service appears. Because the service reads files from disk, a population file may name separate profile files. Agent and user may drive the same world; each event-log line names who issued it ("agent: entity 12 offline"), and the top bar shows the connection. Phases that run anything live (2 onward) depend on the service.

## Who and why

Users: the developer and protocol researchers; later perhaps the public. None of them should need to read docs first.

Core tasks, in order of frequency:

1. **Watch one payment** find its paths and settle, and see why it succeeded or failed.
2. **Break it**: take an entity offline or make it misbehave, and see what changes and who is hurt.
3. **Watch a population trade** over a long time and read the trends.
4. **Stop a long run** and study one payment on the network it has reached.
5. **Open and save** setups, networks, states and outputs, so any run can be repeated with one change.
6. **Read a large network** (2,000+ entities) without losing the payment in the crowd.

Words used on screen: **entity**, **tally**, **payer**, **recipient**, **path**, **hop**, **voter**, **promise**, **vote**, **commit**, **void**. Never node, edge, query, session, nonce, round, consensus, payee, plan. A voter that is not on the path is an "off-path voter". The build setting that picks the participant implementation is labelled **entity model** (Real / Fast) — "entity" qualified so it reads as a setting, not a participant, matching the inspector's "entity implementation (real or fast)".

## Structure

The viewer holds **one world** at a time: a network of entities and tallies, plus its current state. Everything else is a way of looking at that world.

| Mode (top-bar tab) | What it is | World clock |
|---|---|---|
| **One payment** | micro: one payment, stepped | paused; moves only for this payment |
| **Long run** | macro: the population trades; trends | running or frozen |
| **Experiments** | charts of checked-in experiment outputs (secondary) | none |

**Replay is not a mode.** Opening a saved output puts the viewer in the mode that produced it (a one-payment trace opens One payment; a long-run output opens Long run) with a `Recorded` badge in the top bar. The same controls play it; controls that would change the run are disabled with the hint "Recorded run. Press *Run it live* to change it." *Run it live* is a button beside the `Recorded` badge: it rebuilds the world from the setup stored in the output — sending the recorded network inline (so an unlimited-credit network re-runs correctly), or re-running its generator recipe when the output stored one — connects the live service, and leaves the user at step 1 with the first recorded payment pre-filled, ready to press Search. When an output cannot be rebuilt (saved by an older version, or a run with no recorded payment) the button is disabled with the reason.

Moving between modes:

```
            Open / sample / generate
                     |
                     v
   +-----------+  Study one payment here   +-------------+
   | Long run  | ------------------------> | One payment |
   | (frozen)  | <------------------------ | (on a copy) |
   +-----------+     Back to long run      +-------------+
        ^                                         ^
        | opens a long-run output                 | opens a one-payment trace
        +------------------ Open... --------------+
```

- The mode tabs switch freely. One payment always works on a **copy** of the world, so switching back to Long run finds it untouched.
- A world with no trading behaviour (a synthetic network, or the fast entity) disables the Long run tab with the reason as its hint.

### Screen layout (both graph modes)

Five fixed regions. Nothing moves between modes except the contents of the task panel and the bottom bar.

| Region | Holds |
|---|---|
| Top bar | world name and badge; **Open**, **Save**; mode tabs; **Help (?)**; theme |
| Task panel (left, 300px) | the mode's numbered steps; the current step is expanded and holds the one primary button |
| Graph (centre) | the network; view toolbar top-left; legend bottom-left |
| Inspector (right, 320px, collapsible) | what the selected entity or tally is, and what happened to it |
| Bottom bar | narration line; transport (play, step, speed, timeline); event log (collapsible) |

Rule: exactly one **primary button** is visible at any time (filled style), and it is the next sensible action. Every control has a `title` hint; every disabled control's hint says why and what enables it.

Rule: a step's action buttons (e.g. Generate, Search, Proceed, Cancel) sit in a row above that step's fields, never below them, so they are on screen without scrolling past the settings. Rarely used settings collapse under a **More** disclosure, open/closed remembered for the session.

## First use

### Empty state

No world loaded: the graph area shows a start card; task panel and inspector are hidden.

```
+--------------------------------------------------------------------------------------------+
| TallySim                          [Open...]                                  [?] [Dark]    |
+--------------------------------------------------------------------------------------------+
|                                                                                            |
|                 See how payments find their way across a network of tallies.               |
|                                                                                            |
|      +----------------------------+  +---------------------------+  +------------------+   |
|      | [ Watch a sample payment ] |  |  Build a network and pay  |  |   Open a file    |   |
|      |  30 entities. One payment  |  |  Pick a size, generate,   |  |  setup, network, |   |
|      |  is found and settles.     |  |  then choose who pays.    |  |  state or output |   |
|      +----------------------------+  +---------------------------+  +------------------+   |
|                                                                                            |
|      More samples:  A payment that is voided  |  No path exists  |  2,000 entities         |
|                     A voter signs both ways   |  A long run (1 year, 500 entities)         |
|                                                                                            |
|                          ...or drop a file anywhere on this page.                          |
+--------------------------------------------------------------------------------------------+
```

- **Watch a sample payment** is the primary button. It loads the bundled trace, fits the graph, and starts playing at a slow speed (the whole payment in about 20 seconds).
- Samples are small files shipped in the build (`public/samples/`), produced by the tallysim CLI from checked-in setups and regenerated by a script. The same list is under **Open > Samples**. Each sample scenario models a small constant per-link latency, so the recorded events carry real spread-out times and the payment visibly unfolds as it plays.
- A file dropped on the page opens whatever it is; the kind is read from its content, never from a mode the user had to choose first.

### Guided first run

No separate tutorial. Three always-on aids do the guiding:

- **Numbered steps** in the task panel show where the user is and what comes next.
- **Narration line** (bottom bar) says in one plain sentence what just happened: "Entity 12 asks its 3 partners for a path (2 hops from the payer)", "Entity 7 promises its part", "Voter 3 votes commit (2 of 3)", "Committed: every tally on the path is settled."
- **Legend** (bottom-left of the graph) lists only the encodings currently on screen and updates as the payment moves from search to settlement.

On first visit the legend is open and a one-time strip sits above the graph: "Drag to move. Scroll to zoom. Click anything to inspect it. Press ? for all controls." Dismissal is remembered.

### View controls

Toolbar at the **top-left** of the graph, labelled buttons, always visible:

```
[+] [-] [Fit] [Fit to payment] [Rotate L] [Rotate R] [Reset] | [Find: entity id____] | [Focus v] [Filter v] [Lens]
```

| Action | Mouse | Key |
|---|---|---|
| move | drag background | arrow keys |
| zoom | wheel or pinch | `+` `-` |
| fit whole network | | `F` |
| fit to the current payment | | `P` |
| rotate | | `[` `]` |
| reset (fit, unrotated) | | `0` |
| find an entity | | `/` |
| magnifying lens | hold `Shift` or click **Lens**; wheel magnifies, `Alt` + wheel resizes, `Ctrl` aims finely | |
| clear selection or focus | click background | `Esc` |
| play or pause | | `Space` |
| step forward, back | | `.` `,` |
| help | | `?` |

Keys work anywhere on the page unless a text field has focus (no need to click the graph first). **Help (?)** opens an overlay with this table and the full legend. 2D has no orbit; "Rotate" is the 2D equivalent and is labelled as such.

## Legend: what every mark means

One meaning per channel. The legend panel shows the rows in use; Help shows them all.

| Channel | Meaning |
|---|---|
| Entity size | number of tallies it holds |
| Entity fill | the **Colour by** setting (below) |
| Entity ring | its role: payer (thick dark), recipient (thick dark, double), voter (dashed), bad actor or injected fault (red), offline (grey, hollow fill) |
| Entity badge | `C` voted commit, `V` voted void, `!` signed both ways, `↓` got the outcome by asking a peer |
| Tally thickness | total credit capacity; unlimited is a fixed medium width in violet |
| Tally arrow | stock holder to foil holder |
| Tally colour | the payment's state on that tally (below); neutral grey otherwise |
| Dimmed | not part of what is being studied (outside the focus, filter or selected path) — translucent and drawn beneath the rest, so what matters reads over it |

**Colour by** (dropdown in the legend header) sets entity fill. It follows the task and can be overridden:

| Setting | Scale | Default when |
|---|---|---|
| Profile | one colour per profile (categorical, at most 9 plus "other") | at rest; Long run |
| Hops from payer | 6-step sequential ramp: 1, 2, 3, 4, 5, 6+; unreached is neutral | One payment, the Search and Paths steps |
| Payment state | promised (teal), committed (green), voided (crimson flash, then clears) | One payment, the Settle and Outcome steps |
| Balance | diverging: owes, even, is owed | never; user choice |
| Hops from bad actor | 0, 1, 2+ (three steps), harmed entities ringed | a bad actor is selected in Long run |

Tally colours during a payment: **searched** (a tally a query crossed — the hop-ramp colour of the entity the tally reaches, the ring it arrives at), **rejected** (muted rose — a branch nothing ever reached; the hint gives the reason in words), **selected path** (bright accent), **promised** (teal), **committed** (green), **voided** (crimson flash). A tally the search crossed stays its hop colour even if a loop back along it was dropped — only a branch no query ever reached reads rejected. Red and green never carry meaning alone: the narration, step outcome and inspector state it in words.

Animation: a moving dot along a tally is one message in flight (search, promise, vote or record), coloured as its phase. Nothing else moves.

## One payment (micro)

The task panel is a five-step list. Completed steps collapse to one summary line and can be reopened; reopening an earlier step and changing it discards the later steps.

```
+--------------------------------------------------------------------------------------------------+
| TallySim | small-town (copy, day 212) | [Open...] [Save v] | [One payment] Long run  Experiments |
+--------------------------+----------------------------------------+------------------------------+
| 1 Payment            ok  | [+][-][Fit][Fit to payment][Rot][Reset] | INSPECTOR              [>]  |
|   4 pays 27, amount 50   | [Find____] [Focus v] [Filter v] [Lens]  | Entity 12                    |
| 2 Search             ok  |                                         | Profile   retailer           |
|   reached 22 of 30       |         o---o                           | Tallies   6   Online  yes    |
| 3 Paths                  |        /     \         (graph)          | Balance   +140 net           |
|  (*) A  4 hops  cap 80   |   (4)=o===o===o=(27)                    | Role      on path A, voter   |
|      voters 4, 12, 27    |        \     /                          | -- This payment ----------   |
|  ( ) B  5 hops  cap 60   |         o---o                           | 0.4s  asked by 4 (hop 1)     |
|      voters 4, 9         |                                         | 0.9s  answered: path found   |
|  ( ) C  6 hops  cap 200  |                                         | 2.1s  promised               |
|  [ Proceed with A ]      | +-Legend--- Colour by [Hops v]-------+  | 2.8s  voted commit           |
| 4 Settle                 | | o1 o2 o3 o4 o5 o6+  o not reached  |  | -- Tallies -------------     |
| 5 Outcome                | | = selected path   -- rejected      |  | with 4    cap 80/120  +50    |
|--------------------------| | ring: payer, recipient, voter      |  | with 9    cap 0/60    full   |
| Faults (1)               | +------------------------------------+  | -- Make this entity ----     |
|  12 offline from 2.1s [x]|                                         | [Go offline] [Refuse] [...v] |
+--------------------------+----------------------------------------+------------------------------+
| Entity 12 promises its part (3 of 5 promised).                                                   |
| [|<] [<] [ Play ] [>] [>|]  Speed [1x v]  |==search==|=promise=|=vote=|=settle=|   t = 2.1s      |
| Events v   2.1s promise 12 -> 9  |  2.0s record 4 -> 12  |  1.4s path A found                    |
+--------------------------------------------------------------------------------------------------+
```

### Step 1: Choose payer and recipient

In a **live** run this is a numbered action — you are choosing who the payment is between:

- Fields: payer, recipient, amount. Click an entity on the graph to fill the field that has focus (payer first, then recipient); typing an id also works. The chosen two take their rings at once.
- Under "More" (collapsed by default; open/closed remembered for the session): search depth, payment kind (pay someone, or clear around a loop back to the payer), deadline — and, while the live-run build panel still shares this one step with "Build a network" (ahead of the Phase 2 merge), the generator's seed, its generator/capacity-specific parameters, the **entity model**, and the **network conditions / budget** knobs too. The conditions are a **Conditions** group (base link latency in ms; drop / sleeping / late fractions; a late-node latency; a dedicated conditions seed) and a **Budget** group (initial and per-hop discovery budget in ms). They are network-build settings (fixed at generate/load like the entity model), so changing any of them asks for a re-Generate. Left at their defaults (latency 200, every fraction 0, blank budget) the run behaves exactly as before the conditions existed; any non-default knob makes the live run genuinely experience it and is recorded into a Save ▸ Output.
- **Entity model** (under More, default **Real**): which participant implementation the network runs on — **Real** is the `taleus-core` participant that answers bad-actor faults (Refuse, Vote-void, Non-relay); **Fast** is a stand-in for large networks that declines those faults. It is a network-build setting (fixed when the network is generated), so changing it asks for a re-Generate. There is no automatic size cut-off — a very large Real network is slow, never refused — so Fast is the opt-in for big networks that do not need bad-actor faults.
- Primary button: **Search**. Disabled until payer, recipient and amount are valid; the hint names what is missing.

In a **recorded** run the payment is already chosen, so it is not a numbered step — it is the panel **heading** above the numbered list: who pays whom and how much (e.g. "4 pays 27, 50: committed"), reopenable to pick a different recorded payment in the file. Below the heading the numbered steps run Search (1), Paths (2), Settle (3), Outcome (4) — the same steps as the live run, numbered one lower because the payment is no longer among them.

### Step 2: Search

- The search spreads outward from the payer. Each entity takes its hop colour when first reached (the payer itself is marked only by its ring, no fill); each tally takes the hop colour of the entity it **reaches** (the ring it arrives at), so a ring's entities and the tallies arriving there read as one colour; a tally a query actually crossed keeps its hop colour, and only a branch nothing ever reached fades to rose. The legend lists only the hop steps currently on screen, growing as the spread reaches further rings.
- Summary line updates live: "reached 22 of 30 entities, 3 paths so far".
- A search that ends with nothing says so and why: "No path found. The whole-network check says a path exists (5 hops) but the search depth was 4." or "…says no path can carry 50." The comparison with the whole-network check is always shown.
- The primary button becomes **Show paths** when the search ends (it auto-advances during plain playback).

### Step 3: Paths

- One row per found path: letter, hop count, capacity, voters (ids), and what the payer's own software would choose (marked "payer's choice", preselected).
- Hover a row: the path previews on the graph. Select a row: the path takes the accent colour, everything else dims, the view fits to it, and voters take their dashed ring. Off-path voters are drawn where they sit, joined by a dotted line to the entity that nominated them; if the data does not place them, the row says "+2 off-path voters" instead.
- Primary button: **Proceed with A**.
- Recorded run: every found route is listed as a clickable row (letter + hop count), reconstructed from the trace's recorded found-path shapes; the chosen (settled) route is marked "· chosen". Selecting the chosen row isolates the settled route from the header; selecting any other row isolates that discovery route — one selection at a time. The collapsed summary reads a truthful count ("3 routes found"). (Capacity and voter ids per row are the live run's richer view; a recorded row shows letter + hops.)

### Step 4: Settle

Four sub-phases, shown as segments on the timeline and as a checklist in the step:

| Sub-phase | On the graph | Step shows |
|---|---|---|
| Record goes out | dot travels each hop from the payer | "reached 4 of 5" |
| Promises | each tally turns teal as its entity promises | "3 of 5 promised" |
| Votes | each voter gets a ✓ (commit) or ✗ (void) badge | "commit 2, void 0, needed 2 of 3" |
| Outcome spreads | path turns green hop by hop (commit) or flashes crimson and clears (void) | "settled on 5 of 5 tallies" |

The record's own flow is the moving dot: the user sees which entity holds the deciding evidence first and how it reaches the rest, including an entity that fetches it from a peer (`↓` badge).

By the time settlement begins, the chosen path is already lit green all the way to the recipient — it lights the moment a path is found, before the promise colours start walking it. On a large network the search spread never reaches the recipient on its own (the last relay recognises the target and stops forwarding), so without this the picture would jump from the first hops straight to the settled path; instead the recipient is visibly reached in turn. Each hop's green is then overwritten by the promise/commit colour as settlement walks it.

### Step 5: Outcome

- One line: **Committed** / **Voided: entity 9 refused to promise** / **Unsettled: voters could not be reached**. Reasons are plain sentences, one per protocol reason.
- Cost: time from request to settlement, messages, signatures, entities reached, credit held and for how long.
- Records: tallies settled vs left pending; for each pending tally, whether a cooperating partner could have completed it.
- If a fault was injected: harm by hop distance from the fault (0, 1, 2+) — route members counted at each hop (how close to the fault the route ran), **not** a per-entity value lost, which the live answer does not carry. The harm/containment mark is **outcome-aware** — it counts members whose settled state *diverged* from the lift's overall outcome, not a raw completion gap: on a clean **commit** that is the members that failed to commit, on a clean **void** it is 0 (the abort releases every hold and moves no ledger — nobody is harmed), and a **pending** lift made no decision to diverge from (0). So a clean void or pending reads as a success ("Aborted — every hold released; no ledger moved" / "Unsettled — credit held at the cut; only the cut tally's partners are affected"), and the ✗ "harm reached beyond the fault's direct partners" appears **only** on a genuinely torn outcome (a member that did not commit under an overall commit, or one that *did* commit under an overall void) that landed beyond hop 1.
- Buttons: **Save output**, **Run again**, **New payment** (primary).

### Stepping

- `[>]` advances one message; `[>|]` jumps to the next sub-phase; `[<]` and `[|<]` go back. Play runs at the chosen speed (0.25x to 16x, and "one phase per second").
- Going back never re-runs anything: it re-reads what was recorded. Stepping forward past the newest event runs the world just far enough to produce the next one.
- The timeline is segmented by phase and can be dragged. Fault markers sit on it.
- The event log lists every message, newest first; clicking a line jumps there and selects the entities involved. These protocol messages (promise, record, path found) are not themselves issuer-tagged — they are what the protocol emitted, not a command someone sent.
- A **live** run also keeps a separate **Activity** strip that names *who drove each command* — "you" for your own actions, and the other client's name for anyone else sharing the same world: "agent", "cli", or **another browser** ("viewer 2", "viewer 3", …) when a second person has the viewer open on the same simulation (e.g. "you: generate network", "you: search for paths", "agent: inject fault", "viewer 2: settle"). "You" is relative to *your* browser — the other person's browser shows your actions under your label and reads its own as "you", so neither of you mistakes the other's actions for your own. The strip lists the commands in the order they were issued. It sits near the **top** of the build panel on the left, directly under the action row, so a line from another client arrives in view rather than scrolling off the bottom; a newly-arrived line from anyone else briefly flashes so you notice it. It is not interleaved into the bottom-bar event log: the two logs are different things — one is the commands people sent, the other is the protocol messages those commands produced — and keeping them apart keeps each readable. (Only a live session has issuers; a loaded trace file has no Activity strip.)
- Because agent, CLI and viewer can drive the **same** world, the viewer **follows** whoever is driving: when an agent generates or loads a network the graph redraws and the panel returns to picking a payer and recipient (any payment of yours is reset); when an agent runs a payment, its search spread and outcome play out on the graph and replay panel so you can watch the agent work. (A payment already mid-run at the moment you attach is the one exception — a reconnect snapshot carries no recorded trace to animate, so its events can't be replayed; start a New payment to drive one yourself. Simultaneous driving — you mid-search while an agent also drives the same world — is out of scope.)

### Faults

- Select an entity; the inspector's **Make this entity** group offers: go offline, refuse to promise, promise then stop relaying, promise then vanish until after the deadline, answer slowly, vote void, sign both commit and void, send forged records. Select a tally: **Cut this link**, **Slow this link**.
- A fault applies **from the current step onward**. Everything after that point is discarded and replayed with the fault in place; the timeline gets a red marker there.
- Active faults are listed under the steps with a remove button. Removing one replays from its marker.
- A **refused** fault reports why in the Faults row rather than failing silently: a bad-actor fault (refuse, vote void, non-relay) injected while the **Fast** entity model is selected is declined, and the row shows the reason (the Fast participant does not answer bad-actor faults — switch the entity model to Real, which asks for a re-Generate). It clears on the next accepted fault change or a new payment.
- The faulty entity keeps a red ring for the rest of the payment.
- Faults are available while paused or stepping, at any step. In a recorded run the group is disabled (see § Structure).

### Inspector

Click an entity or tally to pin it; hover shows a two-line tooltip only. Sections, top to bottom:

**Entity**
- What it is: id, profile, online or offline, entity implementation (real or fast).
- Properties: its drawn values for every profile property (connectedness, credit given and taken, income, spending, availability, voter role, hostility, …), collapsed by default.
- Balances: net balance; one row per tally (partner, capacity each way, balance, pending holds). Clicking a row selects that tally.
- Role in this payment: payer, recipient, on path, voter, nominated by whom.
- What happened to it: a time-ordered list of this payment's events that touched it, in the narration's wording. Clicking a line jumps the timeline there.
- Make this entity: the fault buttons.

**Tally**
- What it is: the two partners, who holds stock and foil, credit limits each way, balance, capacity each way now.
- In this payment: asked at hop N, rejected (why — only a branch no query ever reached) or on path, promised, settled or released, amount moved. A tally the search crossed that merely dropped a loop back shows that as a soft note, not as rejected.
- History (Long run): share of time full, number of payments carried.
- Cut or slow this link.

Fields the loaded data does not carry are omitted, not shown empty.

## Long run (macro)

```
+--------------------------------------------------------------------------------------------------+
| TallySim | small-town | [Open...] [Save v] | One payment  [Long run]  Experiments      [?][Dark] |
+--------------------------+----------------------------------------+------------------------------+
| 1 World                  | [+][-][Fit][Rot][Reset] [Find____]     | TRENDS                       |
|   small-town.setup       | [Focus v] [Filter v] [Lens]            | Payments succeeding     82%  |
|   500 entities, real     |                                        |  ...of those with a path 94% |
|   Population  [mix v]    |                                        |  [~~~~~~~~~~~~~~~~/\~~~~]    |
| 2 Run                    |              (graph)                   | Capacity: used|stuck|cleared |
|   Until [1 year    v]    |   tallies shaded by how full they are  |  [=====----....          ]   |
|   Speed [Fastest   v]    |   entities coloured by profile         | Balance by profile           |
|   [ Run ]  [Freeze]      |                                        |  [worker ~~~ retailer ~~~]   |
|   day 212 of 365  58%    |                                        | Clogged tallies         37   |
|   [==========------]     | +-Legend--- Colour by [Profile v]---+  | Bad actors              3    |
|   about 40s left         | | o worker o employer o retailer ... |  |  hop 0   1    2+             |
| 3 When frozen            | | tally: empty ----- ===== full      |  |  -310  -45    0   PASS       |
|   [Study one payment     | | red ring: bad actor                |  | Split by [All profiles v]    |
|     here]                | +------------------------------------+  |                              |
|   [Save state]           |                                        | (click a chart to enlarge)   |
+--------------------------+----------------------------------------+------------------------------+
| Day 212. 1,840 payments today, 1,512 succeeded. Clearing freed 4,200.                            |
| [ Run ] [Freeze] [Step 1 day]  Speed [Fastest v]  |=============>-----------|  day 212 / 365     |
+--------------------------------------------------------------------------------------------------+
```

The right-hand region shows **Trends** while nothing is selected and the Inspector when an entity or tally is selected (tabs `Trends | Inspector` at its top).

### Running

- **Run** (primary) starts or resumes. **Freeze** pauses at the end of the current period; the button then reads **Resume**. **Step 1 day** advances one period.
- Speed: Fastest (default), or a fixed rate (1 day/s, 1 week/s) for watching.
- Until: a simulated duration; the run freezes itself there.
- Progress: simulated date, percent, bar, and estimated wall time left. The page stays responsive; the graph refreshes at most twice a second.
- Individual payments are not animated in a long run. The graph shows standing state only.

### Trends

Each is a small line chart over simulated time, sharing one time axis and one cursor; click to enlarge. All can be split by profile.

| Chart | Lines |
|---|---|
| Payments succeeding | success rate; success given a path existed |
| Capacity | in use; stuck on the wrong side; recovered by clearing |
| Balance by profile | one line per profile |
| Clogged tallies | count of tallies full more than a set share of the time |
| Cost | time to settle; messages per payment |
| Bad actors | harm at hop 0, 1 and 2+, by kind (value lost, credit held, effort wasted) |

On the graph: tally colour is how full the tally has been (sequential ramp; the legend row replaces the payment rows). **Filter > Clogged only** leaves the clogged tallies and their entities.

### Bad actors and containment

- Bad actors carry a red ring at all times. **Filter > Bad actors** lists them; clicking one selects it.
- With a bad actor selected, Colour by switches to **Hops from bad actor** (0, 1, 2+), and every entity it has harmed is ringed. The inspector shows its behaviour, a table of harm by hop distance and kind, and **PASS** or **FAIL** for "no loss at 2 hops or more". A failure caused by a colluding voter majority is labelled as such.
- The Bad actors trend shows the same numbers over time for all of them together.

### Freeze, inspect, resume

- Frozen, everything is inspectable: click any entity or tally for its balances and history.
- **Study one payment here** opens One payment on a copy of the frozen state. The top bar shows "copy, day 212" and a **Back to long run** button. The micro payment and its faults never touch the long run.
- **Back to long run** returns to the frozen run exactly as it was; **Resume** continues it.
- **Save state** downloads the frozen state.

## Files

Four kinds, as in the functional spec: **setup**, **network**, **state**, **output**. One Open, one Save.

```
 Open...                                  Save v
 +------------------------------------+   +--------------------------------------+
 | Samples                         >  |   | Setup    (small, hand-editable)      |
 | Recent                          >  |   | Network  (entities and tallies)      |
 | Choose file(s)...                  |   | State    (this moment, to resume)    |
 | (or drop files on the page)        |   | Output   (trace and measurements)    |
 +------------------------------------+   +--------------------------------------+
```

| Opened | Result |
|---|---|
| setup | world generated from it; lands in Long run step 1 (or One payment if it has no trading) |
| network | world at birth; One payment step 1 |
| state | world as saved; frozen in Long run, or One payment at the saved step |
| output | recorded run, in its mode, with the `Recorded` badge |
| experiment output (records or CSV) | Experiments tab |

- A file that fails to load shows its error in a banner under the top bar, in words, with the file name. A network or state written by older code says "Saved by an older version. Open its setup to regenerate it."
- Save entries that do not apply (State with nothing run; Output with nothing recorded) are disabled with the reason.
- The world name in the top bar is the setup's name; an unsaved change (a fault, a different seed) adds a dot.

### Choosing a population

Step 1 of Long run, and the "Build a network" card, hold the world's inputs. Nothing about a profile is edited here.

```
 1 World
   Population [ small-town.population  v ]  [Choose file...]
     500 entities
     worker       60%  ############
     retiree      10%  ##
     retailer     10%  ##
     employer      8%  ##
     ...                         [show all 9]
     ! 12 workers have no employer (too few employers)
     ! flows close: yes
   Entities   (*) real   ( ) fast
   Seed       [ 1 ]
   [ Generate ]
   -- or --
   Plain network [ scale-free v ]  entities [ 200 ]  capacity [ constant v ]   [More v]
```

- The dropdown lists the populations the service finds on disk; **Choose file** picks another population file, and the service resolves the profile files it names. A missing profile file is reported by name.
- The mix is shown as a read-only bar list. Shortfalls and an unclosed money circle reported by the generator appear as warnings under it; they do not block Generate.
- **fast** disables what the fast entity declines (trading, bad actors), with the reason as the hint.
- **Plain network** is the synthetic generator for protocol tests. Its rarely used settings (link loss, latency, time budgets) are under **More**.
- **Generate** is the primary button; afterwards the primary button is **Run** (Long run) or the payer field takes focus (One payment).

## Large networks

Target: a payment on 2,000 entities is as readable as on 30. The means, in order of effect:

1. **Focus** (toolbar). *Payment* (default once a payment exists and the network has more than 300 entities): entities and tallies the payment has not touched are dimmed to near-background and their labels hidden. *Path*: only the selected path and its entities' direct tallies. *Neighbourhood*: the selected entity out to 1, 2 or 3 hops; the rest is hidden, not dimmed. *Off*.
2. **Fit to payment** frames the touched part; it runs automatically when a search ends and when a path is selected.
3. **Filter** (toolbar): by profile; tallies ≥ N; capacity ≥ X; online only; bad actors; clogged only. Filtered-out items are hidden. An active filter shows a count chip ("showing 412 of 2,000") with a clear button.
4. **Level of detail**, automatic:
   - labels: only for selected, hovered, path, payer, recipient and voters; all labels once zoomed in enough that they fit;
   - arrowheads and thickness differences: hidden until zoomed in; untouched tallies draw as hairlines at low opacity;
   - resting and dimmed entities and tallies are translucent whenever a payment is loaded, at any zoom, and the payment's active items always draw on top — so the coloured route reads through the crowd even in a dense network (an entity's role ring stays solid, so it is never lost);
   - message dots: above 200 simultaneous messages, drawn as tally colour changes only;
   - layout: a "Arranging network…" indicator while positions settle; the same network always settles to the same picture.
5. **Find** centres and selects an entity by id.
6. **Lens**: hold `Shift` for a round magnifier at the cursor (momentary), or press the toolbar **Lens** button for one that stays on and follows the cursor (sticky); a faint ring marks its edge. Inside the ring is a real local zoom (a uniform-magnification core, then a compressing ring to the edge); outside it nothing moves. While it is active the **wheel magnifies** it (how strong the zoom is, up to a very high ceiling so a single entity can be isolated inside a dense cluster) and **`Alt` + wheel resizes** it (neither zooms the camera); both settings are remembered for the session. **Hold `Ctrl` to aim finely**: the lens centre then creeps at a fraction of the pointer speed (the stronger the magnification, the slower it creeps), so at a high zoom you can settle the ring on one entity instead of overshooting it; the OS cursor hides and you aim with the ring, and a click picks the entity under the ring. Positions are distorted for display only; clicking and hovering work through it. 2D only.

**Recommendation.**
- **Lens: build with the large-network phase.** It is a display-only change in the 2D renderer and helps exactly where focus cannot (dense hubs inside the touched region).
- **3D: build after everything else, and only if needed.** The tasks here are reading a path and a frontier; focus, filter and fit address those directly. 3D needs a second renderer and layout, makes picking and depth harder, and would have to re-implement every overlay in this document. Decide after the large-network phase by trying the 2,000-entity sample; if built, 2D stays the default and 3D is a toggle in the view toolbar where "Rotate" becomes "Orbit".

## Experiments (secondary)

Kept as a plain chart view of checked-in experiment outputs: load a file (or the sample), choose x, measurement and series; each point is the mean over seeds. No comparison UI; two outputs are compared outside the viewer. Clicking a point shows that cell's settings and, when a matching setup file is given, **Open this setup**.

```
+--------------------------------------------------------------------------------------------+
| TallySim | [Open...] | One payment  Long run  [Experiments]                    [?] [Dark]  |
+-------------------------+------------------------------------------------------------------+
| File  found-vs-oracle   |  payments finding a path (given one exists)                      |
| X      [tallies/entity] |  1.0 |            .--------o--------o                            |
| Show   [found, given    |      |       .---'                                               |
|         a path exists]  |  0.5 |   .--'                                                    |
| Lines  [network kind]   |      | o'                                                        |
|                         |      +-------------------------------------  tallies per entity  |
| Each point is the mean  |  -- scale-free   -- small-world   -- clustered                   |
| over seeds.             |                                                                  |
+-------------------------+------------------------------------------------------------------+
```

## Change list against the current viewer

Tags: **[now]** builds on today's traces and in-browser engine. **[sim: X]** needs a simulator capability from the functional spec that does not exist yet (real-entity runs, profiles, long-run trading, freeze/resume, live micro stepping, save formats). **[sim: small]** needs a small tallysim seam only.

### Phase 1: shell, samples, legend, inspector (replay only) [now]

1. **Replace** the `Graph | Sweep` toggle and the `File | Live-run` source tabs with the top bar (Open, Save, mode tabs `One payment | Long run | Experiments`, Help, theme). Long run tab present but disabled ("needs a world with trading").
2. **Add** the empty-state start card and bundled samples (commit, void, no path, 2,000 entities; the others join as their phases land), with their setups and a regenerate script. **Remove** the 3,000-entity "Load sample" that has no payment.
3. **Add** drag-and-drop open with kind detection; errors in a banner.
4. **Rebuild** the left panel as the step list, driven by a recorded trace: a payment **heading** lists the recorded payments (replaces the session dropdown) and the four numbered steps below it — Search (1), Paths (2), Settle (3), Outcome (4) — follow the timeline. (A live run keeps the payment as numbered step 1, "Choose payer and recipient", so its steps run 1 to 5.)
5. **Add** the bottom bar: narration line, transport with step forward/back by message and by phase, phase-segmented timeline, event log. **Merge** the replay panel's play, speed and scrub into it.
6. **Add** the legend panel with Colour by (Hops from payer, Payment state; Profile and Balance appear when data has them) and the Help overlay.
7. **Change** search colouring from "round" to **hops from payer** with the fixed 6-step legend; **remove** the "colour by session" toggle (one payment is studied at a time).
8. **Change** resting tallies to neutral colour with thickness for capacity; **remove** the blue capacity ramp (colour is reserved for payment state). Size entities by tally count. Add role rings and vote badges; **move** sleeping/late marks to the "offline" and "slow" ring/inspector wording.
9. **Add** the pinned inspector (entity and tally: what it is, role, what happened, per-tally rows) from data in today's trace; keep hover as a short tooltip.
10. **Move** camera buttons to the labelled top-left toolbar, add Fit to payment, make keys page-wide, replace the gesture hint with the one-time strip.
11. **Rename** throughout: payee → recipient, route → path, session/query → payment, node → entity, edge → tally, "referee-only voters" → "off-path voters", Sweep → Experiments, Replay → (gone; `Recorded` badge), Download trace → Save > Output.
12. **Keep** the Experiments view as is, apart from the rename and plain-word axis labels.

### Phase 2: one payment, live, on a plain network [now, one item sim: small]

1. **Merge** the live-run form into "Build a network" (step-1 World block, Plain network row, settings under More) and One payment step 1 (click to pick payer and recipient, amount).
2. Step 3 lists every found path with exact shape; select, preview, **Proceed with** the chosen one. [sim: small: proceed with a caller-chosen path instead of the payer's own choice]
3. Run settlement live through the simulation service and stream it, so steps 4 and 5 work without a file.
4. Step 5 outcome with void reasons in words and cost figures; the whole-network check for "no path found" (run in the browser on the loaded network); and, when a fault was injected, harm by hop distance from the fault with the containment pass/fail.
5. Save > Output and Save > Network for a live run; *Run it live* from a recorded output.
6. Faults chosen **before Search or before Proceed** on a named entity or tally (offline, refuse, cut link, slow link, vote void). [sim: small: per-entity fault list rather than fractions]

### Phase 3: large networks [now]

1. ✓ Focus (payment, path, neighbourhood), Fit to payment auto-runs.
2. ✓ Filter menu and count chip (profile filter appears when profiles exist).
3. ✓ Level-of-detail rules; "Arranging network…" indicator. (Message-dot colour-only rule wired but dormant until phase-5 live stepping — no per-message dot animation exists yet.)
4. ✓ Lens: hold `Shift` for a momentary magnifier at the cursor, or the toolbar **Lens** button for a sticky one; the wheel magnifies it (a real local zoom, up to a high ceiling for isolating one entity in a crowd) and `Alt` + wheel resizes it. Hold `Ctrl` to aim finely — the centre creeps at a fraction of the pointer speed so a single entity can be settled on and clicked at a high magnification. 2D renderer only (`feat-tallysim-viewer-3d` stays in backlog).

### Phase 4: worlds, populations, files [sim: profiles, real-entity runs, save formats]

1. Population picker with mix, shortfall and flow warnings; real/fast choice.
2. Open and Save for setup, network and state; world name and unsaved dot; Recent.
3. Profile colouring, profile filter, full inspector (properties, balances, pending holds).
4. Experiments: **Open this setup** from a chart point.

### Phase 5: stepping a live payment, faults at any step [sim: live micro stepping]

1. Forward step past the newest event runs the world one message.
2. Inject or remove a fault at the current step; replay from its marker; fault list and timeline markers.
3. The remaining behaviours (stop relaying, vanish until after the deadline, sign both ways, forged records, flooding, false capacity).
4. Harm by hop distance in step 5 for faults injected **mid-run** (the before-Search / before-Proceed fault subset already shows it in phase 2, measured as route members by hop plus the outcome-aware divergence count — members whose settled state diverged from the lift's overall outcome, not a raw completion shortfall).
5. Off-path voters drawn with nominator links (needs them in the lift data).

### Phase 6: long run [sim: long-run trading]

1. Long run task panel, run/freeze/step/speed/until, progress.
2. Trends region with the six charts, shared cursor, split by profile.
3. Tally fullness shading; clogged filter.
4. Bad-actor rings, Hops from bad actor colouring, containment table and PASS/FAIL.
5. Open a long-run output as a recorded run.

### Phase 7: freeze, inspect, resume [sim: freeze/resume]

1. Study one payment here (copy), Back to long run, Resume.
2. Save state from a frozen run or a micro step; open it again.

### Phase 8: 3D (only if phase 3 proves insufficient)

Backlog `feat-tallysim-viewer-3d`, as a toggle; 2D stays default.

## Phase 1 acceptance checklist (developer)

Agents prepare the samples first. Run `yarn sim:viewer`, open the printed address.

1. Page shows three cards. Press **Watch a sample payment**. See: a 30-entity network with the committed route *spreading* over ~20 s (teal→green) and "Committed…".
2. Look bottom-left. See: a legend whose rows change from hop colours to promised/committed as the payment plays.
3. Press `[|<]`, then press `[>]` five times. See: one message per press, and the sentence above the buttons changing each time.
4. Click any entity on the green path. See: the right panel names it, its role and a timed list of what happened to it. Click a line in that list. See: the timeline jump there.
5. Click a tally on the path. See: its two partners, capacity each way and "promised… settled".
6. Press **Fit**, scroll the wheel, drag the background, press **Rotate L**, press `0`. See: zoom, move, turn, and back to the starting view.
7. Press `?`. See: a list of every control and every colour.
8. Press **Open > Samples > A payment that is voided**. See: the path flash crimson and clear; step 5 reads "Voided".
9. Press **Open > Samples > No path exists**. See: the spread stop; step 2 reads "No path found".
10. Press **Open > Samples > 2,000 entities**, press Play, then press **Fit to payment**. See: the view frame the coloured part of the network, the search spread hop by hop, and the path light green all the way to the recipient before the promise colours walk it — not a jump from the first hops to Settle.
11. Hover the disabled **Long run** tab. See: a hint saying why.
