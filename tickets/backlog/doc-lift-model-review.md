description: Work through the review of docs/drafts/lift-model.md (the developer's informal statement of tallies, lifts, harm and healing) item by item, recording a disposition for each and applying the accepted ones in stages. Interactive with the developer; not for tess.
prereq:
files: docs/drafts/lift-model.md, docs/index.md, packages/tallynet/docs/design.md, tickets/backlog/tallynet-lift-formal-model.md
----

## How to work this

Unnumbered on purpose: worked with the developer, not by tess. Line numbers refer to
the original notes, as first committed: `git show 4a48f53:docs/drafts/lift-model.md`. The editorial pass
(spelling, grammar, terms, sections) has since moved lines; it changed no substance. For each item fill **Disposition** (`accept` / `amend: …` /
`reject: …` / `defer`), then apply the accepted and amended items in small commits. When done, the document is
numbered (E2), moved out of `drafts/` (E1), and becomes the informal spec `tallynet-lift-formal-model` answers to.

## A. Where the notes differ from the current tallynet design

### A1. Participants vs voters (line 54)
"If any party fails to sign by expiration, any other party may vote to void." In tallynet only *voters*
vote. A participant that never promised may sign a no-promise after the deadline; nobody else can void on
its behalf. At the deadline a voter holding an incomplete promise set votes no-commit. The notes should
separate **participants** (promise / refuse) from **voters** (commit / no-commit); one party may be both.
The formal model needs that split.

**Disposition:**

### A2. Commit votes and the race (line 55)
"Any party in possession of a block of unanimous promise signatures may affix a vote to commit." Sharper:
a voter votes commit if it holds the complete promise set *before its deadline*, and no-commit at its
deadline otherwise. Two honest voters can therefore disagree (one saw the full set in time, one did not).
That race is why a strict majority is required; say so.

**Disposition:**

### A3. Refusal is final only before completion (line 53)
"If any party signs refusal, the lift is provably dead." True only while the promise set is incomplete. A
participant that signs both promise and refusal is equivocating, and a complete promise set may already
exist using its promise. Tallynet keeps both faces as equivocation evidence (design.md § Equivocation proof
kept). State the rule for that case.

**Disposition:**

### A4. Completion does not depend on neighbour propagation (lines 57–60)
The one-way incentive (the grantor must chase the record to be made whole) is right and worth keeping. But
the signed record is self-proving: any party holding it can apply it to its own tallies, and tallynet pushes
it to every reachable member and lets members pull from voters or contact points. The incentive explains
*who wants* to chase the record, not the mechanism that delivers it.

**Disposition:**

### A5. Voting rules are proposal parameters (line 50–51)
"The lift contract should specify voting rules." Under "no global rules", voting rule, deadline and voter
set are *proposal parameters* each node accepts or refuses before promising (tallynet design.md principle
0). A contract may name defaults; a node's consent is its own acceptance.

**Disposition:**

## B. The main gap

### B1. Rules for Harm vs voters (lines 66–68)
"Harm should not propagate beyond a direct partner." A voter is usually nobody's tally partner, so a silent
or colluding voter majority harms *every* participant on the route, including remote ones. This is the one
place the tally contract does not reach. The rule holds only with an added premise such as: each participant
accepted that voter set and so consented to its risk.

**Disposition:**

### B2. Harm bounded by credit limit has an exception (line 67)
"Limited to the quantified risk the partner signed up for." Remedy 1 (bilateral unreserve, in
`feat-lift-timeout-release`) lets a late commit push a tally past its credit limit for a while. State that
exception, or note that the two partners chose it when they co-signed the unreserve.

**Disposition:**

## C. Missing

### C1. What "committed" means (near line 71)
A lift is committed the moment a majority of commit signatures *exists*, whether or not anyone has seen it.
That is why no one can safely decide "void" alone. Line 71 comes close; make it explicit. It is the central
definition in the TLA+ model.

**Disposition:**

### C2. Clocks
Safety (all edges commit, or all void) must hold under any clock behaviour. Deadlines and clock skew should
affect only whether and when a lift resolves.

**Disposition:**

### C3. Equivocation as a failure mode (line 74)
Line 74 lists only silence. A voter signing both commit and no-commit counts for neither side, so a majority
of equivocators also stalls the lift. List it beside silence and partition.

**Disposition:**

### C4. Linear vs circular lifts (lines 33–35)
`tallynet-lift-formal-model` assumes a closed circuit. A payment lift is an open path, and the payer's and
payee's incentives differ from a relay's. Decide whether the model covers both.

**Disposition:**

### C5. Authority for secession (lines 47–49, 80)
The cadre acts only within signed trading variables. Secession is outside them, so it needs the party's
master key or a human decision. Line 80 ("real signing keys") implies this; say it explicitly.

**Disposition:**

### C6. Relay margin (line 39)
The small benefit an intermediary gets from a lift is the incentive behind propagating searches. One line.

**Disposition:**

## D. Small fixes

- D1. Line 1: `#Tally` → `# Tally`.
- D2. Line 40: "cash memory" → "cache".
- D3. Line 68: "beyong" → "beyond".
- D4. Line 82: "seceed" → "secede".
- D5. Line 60: "refereees" → "voters".
- D6. Line 38: "his" → "its" or "their".

**Disposition:** done in the editorial pass (title now "Taleus Lift Model (informal)"; "referees" → voters).

## E. Placement and structure

### E1. Where it lives
Put it in the repo as the informal spec the TLA+ model answers to: `docs/lift-model.md` rather than tallynet,
since most of it concerns tallies, incentives, contracts and harm (Taleus concerns). Protocol claims point at
tallynet design.md's principles rather than repeating them.

**Disposition:**

### E2. Numbered statements
Number the statements: **A1…** assumptions, **R1…** rules, **C1…** claims. Each TLA+ invariant or property
then cites what it checks ("C3 holds under A1–A4; fails without A2"). MyCHIPs' DSR assumption list worked
this way and was that effort's most useful part.

**Disposition:**
