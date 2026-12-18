description: When a farm worker machine dies partway through a run, the sweep can fail even though other healthy machines were standing by — the one retry tends to land back on the machine that just died instead of a different one.
files: packages/tallysim/src/farm/scheduler.ts, packages/tallysim/src/farm/scheduler.test.ts
difficulty: medium
----

## Background

The tallysim job farm (`yarn workspace tallysim farm --hosts <file>`) spreads a batch of independent
simulator jobs across several machines on the developer's LAN. Each machine offers some number of parallel
"slots". The pure scheduler (`src/farm/scheduler.ts`) keeps every slot busy and, if a job's machine drops out
mid-job (a `host-lost` outcome), **retries that job once**.

The LAN transport (`feat-tallysim-farm-lan`) is the first thing that actually produces a `host-lost` at
runtime — before it, the only worker was the local machine, which never loses a host. So this gap was dormant
until that feature landed; it is now reachable on a real multi-machine run.

## The problem

The scheduler requeues a lost job to the **front** of the pending queue and then dispatches it to the next
free slot. Free slots are taken last-in-first-out, and the slot freed by the loss is the one just pushed back.
So in the common case (more jobs than slots, machines kept busy) the retry is dispatched **to the very machine
that just failed**. If that machine is genuinely down — powered off, unplugged, crashed — the retry loses
again, and a second loss for one job fails the entire sweep.

The practical consequence: a long LAN sweep across, say, four healthy machines plus one that dies halfway
through can fail outright, discarding all the completed work, even though the four survivors could have
finished the dead machine's jobs. The failure is at least **loud and safe** — the farm stops with a clear
error and never produces a wrong or partial merged artifact — but the resilience the LAN feature is meant to
offer ("a flaky host doesn't sink the run") is not actually delivered for a host that dies after preflight.

The feature's own prose was corrected during review to stop claiming the retry happens "on another worker"
(it says "on the next free slot" now, matching what the code does), but the underlying behaviour is still
worth improving.

## What a fix should achieve

A `host-lost` retry should **prefer a slot on a different worker** than the one that just lost the job, when
any other worker has (or soon will have) a free slot. Only when no other worker can take it should it fall
back to retrying on the same machine. A permanently-dead machine should cause its in-flight jobs to be
re-run on the survivors, and the sweep should complete, as long as at least one healthy worker remains.

Edge cases to keep in mind:
- A single-worker farm (including the default localhost-only run) must behave exactly as today.
- The determinism contract is unaffected — which machine runs a job never changes the job's output bytes or
  the job-order merge; this is purely about *where* a retry is scheduled.
- Don't starve: if the only free slots are on the failed host and it is actually fine again, the job should
  still eventually run rather than hang.

## Use case

Developer kicks off an overnight parameter sweep across the lab's spare machines, one of which reboots for
updates at 2am. In the morning they want the sweep finished on the machines that stayed up, not a failed run
and a wasted night.
