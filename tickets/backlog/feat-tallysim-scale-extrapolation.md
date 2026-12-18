description: LOW PRIORITY. Predict what a large trading run (e.g. 500 entities × a year) would cost and show, by fitting a ladder of small runs, instead of running it. The 500 × 365 showcase did not finish day 1 in 3.5 h on one core of twelve.
prereq:
files: packages/tallysim/experiments/trading-year/, packages/tallysim/experiments/RESULTS.md
difficulty: medium
----

## Why

The 2026-12-06 showcase (500 entities × 365 periods, commit 0d5b828, run on sun) ran for more than 3.5 h at 100% of one core and
never finished period 1. The developer killed it. Discovery cost grows faster than linearly with entity count
(`real-entity-scale`, RESULTS.md memory-profile caveat), so the full-size run is out of reach on one process.

## Do

- A ladder of small runs: entity counts (e.g. 25, 50, 100, 150, 200) × a few periods each, with several seeds. Run them
  in parallel across cores and hosts with the farm (`feat-tallysim-farm-core` / `-lan`); one run uses one core.
- Fit wall-clock per period, memory, and the headline economic metrics against entity count. Report the fitted
  curve and the extrapolated cost of 500 × 365, with error bars.
- Say which metrics look stable with scale, so a smaller run can stand in for the large one.
- Log the results in RESULTS.md.

## Related

`feat-tallysim-distributed-world` is the follow-on for when a single network must outgrow one core or one machine.
The showcase showed that one run uses one core of twelve.
