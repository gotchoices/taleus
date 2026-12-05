----
description: Add a test that boots the real simulator server as a child process pointed at a population setup file on disk, since the only coverage today stops short of the actual spawned-process path.
files: packages/tallysim-server/src/e2e-spawn.test.ts, packages/tallysim-server/src/setup-file.ts, packages/tallysim-server/src/world-host.ts, packages/tallysim-server/src/bin.ts
difficulty: easy
----

## Background

The simulator server (`tallysim-server`) can be booted with `--setup <file>`, which loads a world before any
client attaches. One accepted setup shape is a **population recipe**: a file naming a population (inline, or a
filename under `populations/`) whose mix references profile files under `profiles/`. The host reads those files
off disk, validates the population, and installs the resulting network.

That disk-resolution logic and the command it produces are both unit-tested (`setup-file.test.ts` with a
fixture-map resolver; `world/world.test.ts` at the command level). What is **not** tested is the fully
integrated path: a real child process (`dist/bin.js`) booted with `--setup` pointing at genuine
`populations/*.json` + `profiles/*.json` files on disk, reading them through the real `readFileSync`-backed
resolver.

The existing `e2e-spawn.test.ts` already covers the other setup shapes (serialised network, generator recipe)
by spawning the built binary against a tmp root. The population shape should get the same treatment.

## What to add

A case in `e2e-spawn.test.ts` that:

- writes a small valid population and its referenced profiles under a tmp root (`populations/<name>.json` +
  `profiles/<name>.json`), plus a setup file naming that population;
- boots `dist/bin.js` with `--setup` at that file and a matching `--root`;
- confirms the server comes up with the world installed (e.g. an MCP `query network` returns the profiled
  network, `meta.generator === 'profiled'`);
- ideally also exercises the boot-notice path: a deliberately non-closing population should still boot, with the
  health notice appearing on **stderr** (not stdout — stdout is the MCP channel).

Keep the population tiny (single-digit `size`) so the spawned boot stays fast.

## Why this is low-risk / backlog, not urgent

Every piece is already unit-tested in isolation; this closes the fidelity gap between the unit tests and the
real spawned process. No defect is known in the integrated path — this is coverage hardening, so it sits in the
backlog rather than blocking anything.
