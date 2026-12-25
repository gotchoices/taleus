# taleus-node

The always-on side of a Taleus party: a headless process on one of the party's machines that watches
the party's tallies and acts for it — finishing formation, answering route queries, judging and
conducting lifts — continuously, where the phone does so only while its app is open. It plays the role
MyCHIPs site servers played, now on the party's own machine ([`docs/architecture.md` § The cadre
conducts a lift](../../docs/architecture.md#the-cadre-conducts-a-lift)).

It needs no network protocol of its own: every lift step is a fact recorded on a tally strand, which
its cadre node replicates ([§ The tally strand is the protocol](../../docs/architecture.md#the-tally-strand-is-the-protocol)).
It acts for the party in a lift only while it holds that lift's lease in the party's portfolio, so any
other machine of the party can take over.

## Deployment

Either a client of the machine's cadre node, or a Sereus extension package loaded into the node
(sereus `docs/cadre/extensions.md`); which one is open.

## Status

Scaffolding stub. No behavior yet.
