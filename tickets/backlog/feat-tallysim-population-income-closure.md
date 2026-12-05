description: In the shipped example population, executives and students only ever pay others — no profile pays them through a tally — so the generator's money-circulation check flags them as draining; give them an in-network income source (or decide the drain is intended).
files: packages/tallysim/profiles/executive.json, packages/tallysim/profiles/student.json, packages/tallysim/profiles/employer.json, packages/tallysim/populations/default.json, packages/tallysim/src/population/generate.test.ts
difficulty: easy
----

The profiled generator (`generateProfiledNetwork`) reports whether money can circulate: every
*participating* profile (one with tally flows, or with income/spending) must sit on a directed cycle of
payments, or the population drains and stops. With the committed starting profiles, the default population
reports `closes: false` with `drainingProfiles: ['executive', 'student']`:

- **executive** buys from retailers and professionals but sells to nobody — its high income is exogenous
  (`incomePerPeriod`), arriving over no tally.
- **student** buys from retailers; its small income is likewise exogenous.

(Worker, employer, retailer, supplier, professional, retiree and connector all close — retirees are paid
through the connector, modelling a pension paid out via a community bank.)

A standing test (`generate.test.ts`, "flow closure flags the profiles nobody pays") asserts exactly this
outcome, so the current state is visible and guarded, not broken. This ticket is the calibration decision:

- Either give each drain an in-network income source, e.g. executives *give* (sell management services to)
  employers, students *give* part-time labour to retailers or employers — remembering wiring is two-sided,
  so the counterpart profile needs the matching `take` preference;
- or decide the exogenous-income drain is the intended model for these profiles and record that in
  `docs/design.md` § Population (Starting files), relaxing the standing test to match.

Whatever changes, the shipped default population ideally reports `closes: true`, since the trading run will
use it as the flagship example of a working economy. Update the standing test's expectation alongside the
data.
