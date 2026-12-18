description: Independently re-model the shortlisted lift algorithms in the audit model, from their rule-set documents rather than from the main model, so the headline safety results do not rest on one model written and checked by the same process.
prereq: tallynet-lift-algorithm-catalog
files: packages/tallynet/formal/audit, packages/tallynet/formal/findings
----

**Worked by the developer with the agent, not by the tess runner** (kept in `backlog/` for that reason;
`formal/audit/` is developer-owned).

## Why

Every seal and escalation-ladder result comes from `Local.tla`, written and checked by tess agents, mostly by
bounded search. The audit model (`formal/audit/AuditRecovery.tla`) caught real issues before. A fresh model of
the shortlist, written from the catalog's rule-set documents, checks both the safety claims and that the
documents say what the main model did.

## Scope

- Shortlisted algorithms only (`packages/tallynet/catalog`, status shortlist).
- Claims to re-check: no honest party short at rest; the payee's ship signal never reversed (seal); the
  exclusivity bound (a sealed-and-voided lift needs ≥ `VoidNeed` double signers); one stolen high key is one
  void vote; catch-up convergence.
- Report agreements and disagreements as a findings section; do not rewrite earlier sections.
