---
name: Local lift, free release (L0)
slug: local-lift-l0
status: explored
base: local-lift
short-name: tr0:ndk4-jd5z
cid: bafyreicykcp3esh24faazug7fpyw57acyvq6ep4cve5d5nozigvwmsjux4
evidence: bounded
profile:
  honest-short: "Yes under free release: a party two seats from a silence can end short, even all-honest (C5)"
  stays-locked: "a tally with a silent receiver never releases; the loss can strand a remote party"
  needs-person: "no"
  known-flaw: "free release breaks containment (C5) even when everyone is honest"
missing-terms: []
findings:
  - file: local-lift.md
    section: "13.48961 local lift — L0 (two-party release): release outranks commit, the race, and who hangs on a silent receiver"
  - file: local-lift.md
    section: "13.62 local lift — release spacing as a formula: the safe gap by position and route length"
  - file: summary.md
    section: "What to decide first"
---

# Local lift, free release (L0)

The base of the [local-lift](local-lift.md) family. Past the deadline plus a short grace period, the
**giver** of a still-pending tally asks its **receiver** to sign a **release** chit. The tally then moves no
value, and a commit that arrives *later* does **not** revive it — **the release outranks a late commit**.
The release is strictly **two-party**: only the receiver's signature releases, so a **silent receiver means
no release, ever**.

Short name **`tr0:ndk4-jd5z`** · CID `bafyreicykcp3esh24faazug7fpyw57acyvq6ep4cve5d5nozigvwmsjux4`.
This is vocabulary 0 (expressible in today's rule language); the typed rule set is `localLiftL0RuleSet` in
[`../src/ruleset/catalog.ts`](../src/ruleset/catalog.ts). Its release deadline is a single flat
`expiry + grace`, with no per-position step (unlike [release as written](release-as-written.md) and the
[leading mix](leading-mix-final.md)).

## The common base

Builds on [the local-lift family](local-lift.md), which in turn builds on
[payee decides](payee-decides.md). L0 is the family's base variant: the two-party release with nothing added.
Appendix A7 (the `L0` block) in [`../docs/lift-rules.md`](../docs/lift-rules.md) is the normative source.

## What was measured

From [`../formal/findings/local-lift.md`](../formal/findings/local-lift.md) § 13.48961 (L0 itself) and § 13.62
(the safe release-spacing formula), and the free-release note in
[`../formal/findings/summary.md`](../formal/findings/summary.md) § What to decide first. Evidence strength is
**bounded** — the containment break is a found counterexample, not a general proof; stated as the findings
state it.

- **Can an honest party end short?** **Yes** under free release: a remote party, two tally-hops from a
  silence, can end one unit short — and it happens **even when every party is honest**. This is the broken
  **containment** result (**C5**; the summary names the witness `scratch-LocalRemoteShortBSW`).
- **Most a cheater gains:** no more than walking away from one tally (the family-wide walk-away ceiling).
- **Evidence left behind:** releases are signed and attributable; a refusal to release looks like an outage
  (C9).
- **What can stay stuck:** a tally whose receiver is silent never releases, so the loss can strand a party
  behind that silence.
- **Must be trusted / online:** the payee, and the receiver of each tally (to release it).

## Known flaws

- **Free release breaks containment (C5).** Signing a release as soon as the deadline passes — without first
  seeking the same release toward the payee — lets a short land on a party well away from any silence, with
  no one at fault. The **seek-first** tightening ([L0+SF](local-lift-l0-seek-first.md)) and delivery
  schedules that keep the release spacing wider than the message bound (§ 13.62) restore containment. Free
  release is, in effect, the "what breaks if you skip the seek step" boundary case.
- **A silent receiver blocks release forever.** Because only the receiver's signature releases the tally, a
  receiver that goes dark leaves the giver's credit reserved with no in-protocol way out.

## Open questions

- Whether a flat `expiry + grace` deadline is enough, or whether the release must be spaced per position
  along the route (as § 13.62's formula and the leading mix do) to stay safe past a dark relay.
