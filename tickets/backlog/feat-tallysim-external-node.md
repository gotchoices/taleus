description: Let a real device (the developer's phone running the Taleus app) join a simulated network as one of its entities, so a payment made in the app's UI travels through the simulated population and paints live in the viewer.
prereq: feat-tallysim-taleus-tier, feat-engine-cadre-mode
files: packages/tallysim/docs/spec.md, packages/tallysim-server/, packages/taleus-sereus/
difficulty: hard
----

Developer goal, for when the simulator is mature: run a simulated cluster, make the phone one of its nodes, pay
someone from the app's UI and watch the interaction paint in the viewer.

Shape (to design then): the simulated world's transport and shared-tally store get a gateway entity that stands for
the external device, bridging its real Sereus traffic (strand writes, TallyNet messages) to the simulated ones, and
the scheduler runs in real time while it is attached. Fits the spec's seams: entities interact only through the
transport and the shared-tally store, addressed by id.
