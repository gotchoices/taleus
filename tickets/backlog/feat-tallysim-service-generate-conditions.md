description: The browser live view can't yet reproduce the realistic message timing that recorded sample runs show, because when it asks the simulation service to build a network there's no way to set per-link latency; add those timing knobs to the service's network-build command.
files: packages/tallysim-viewer/src/live/service-session.ts, packages/tallysim-viewer/src/live/build-scenario.ts, packages/tallysim-viewer/src/live/controls.ts, packages/tallysim/src/sim/scenario.ts, packages/tallysim-server/
----

## What's missing

When a developer uses the viewer's **Build a network and pay** (live) view, the viewer asks a running
simulation service (`tallysim-server`) to build the network. That build request carries only the network's
shape — the generator, its parameters, the per-tally capacity distribution, and a seed. It carries **no
per-link conditions**: no message latency, no dropped-message rate, no sleeping (temporarily unresponsive)
nodes, and no search budget.

The bundled **sample** traces (the ones Open ▸ Samples loads) were recorded with those conditions on — notably
a per-hop latency — so their discovery events land at realistic, spread-out times and the viewer animates the
search visibly fanning out across the graph over ~seconds. A **live** network, built without them, emits all
its discovery events clustered near time zero, so the spread animates near-instantly: the developer sees the
end state pop into place rather than watching the search travel.

This is a fidelity gap only — a live run is still correct, routes the same, and saves a valid trace. It just
doesn't *look* like the recorded samples, which undercuts the live view's main purpose (watching a search
spread).

## Why it isn't fixable in the viewer

The viewer must not re-add conditions client-side: it only draws the events the service produces, and the
timing has to come from the simulated protocol run itself (the service applies latency as it drives the real
`tallynet` search). Faking spread-out times in the browser would desync the animation from the recorded trace
the run also saves. So the knob has to live on the service's network-build command, which the viewer then sets
from its form. This is flagged in `service-session.ts` in two places: the conditions/latency gap note near the
top of the file, and the note in `buildHeader` (where the live header is stamped with no conditions).

## Expected behaviour

- The service's network-build command accepts an optional conditions spec (at least per-link latency; ideally
  also drop rate, sleeping-node fraction, and a search budget — the same declarative conditions a recorded
  `tallysim` run already supports, see `scenario.ts`'s conditions shape).
- The viewer's live form exposes at least a latency control (the form previously carried conditions/budget
  fields before the switch to the service path; this restores the ability to set them) and threads the value
  into the build request via `build-scenario.ts`.
- A live run built with latency animates its discovery spread over real time, matching how a recorded sample
  of comparable size looks — and the saved trace it produces carries those same event times.
- With no conditions set, behaviour is unchanged from today (events near t = 0): the knob is additive, not a
  new default.

## Not in scope

The exact set of knobs and their form presentation is a design call for whoever picks this up; the minimum
that closes the gap is **per-link latency**. Dropped messages / sleeping nodes / budget are the natural
companions (they're the other `tallysim` conditions) but can land incrementally.
