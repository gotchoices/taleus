description: Let an agent connected to the simulation service over MCP follow a run as it happens (the stream of trace events and other clients' commands), not only query the end state, so an agent can watch what a person is doing in the viewer.
prereq:
files: packages/tallysim-server/, packages/tallysim/docs/spec.md
difficulty: medium
----

Found during the phase 2 check: the MCP tools can issue commands and `query` end-of-run state, but cannot see the
event stream or the commands another client (the viewer) issued. Add a cursor-based read (e.g. `events since seq N`,
with issuer, command and trace events), cheap enough to poll, so an agent can follow a live session.
