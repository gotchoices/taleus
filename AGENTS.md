Focus: Taleus — MyCHIPs reboot on Sereus. Tallies (private credit relationships) as two-party Sereus strands; lifts via TallyNet (the in-repo port of ChipNet) over the tally graph.

## Repo orientation

- `docs/` — design docs. [`docs/index.md`](docs/index.md) is the map (front door); [`docs/architecture.md`](docs/architecture.md) is the canonical system overview — read it before any non-trivial work. Topic deep-dives and [`docs/STATUS.md`](docs/STATUS.md) (open items) are linked from the index.
- `docs/old/` — legacy docs from the pre-Sereus prototype (bespoke bootstrap protocol, chunk negotiation design). Reference only; do **not** treat as current design. The old `src/`/`test/` bootstrap module is retired — Sereus strand formation replaces it.
- Yarn-workspaces monorepo under `packages/`: `taleus-core` (platform-neutral core library + Quereus sApp schema in `packages/taleus-core/schema/`, `draft1.qsql`), `tallynet` (platform-neutral lift protocol: route discovery + atomic commit across tally strands; a port of ChipNet, depends on nothing in this repo — see `packages/tallynet/docs/design.md`), `taleus-model` (the Taleus apps' shared model: what screens read and do, behind one switch between mock fixtures and the engine; framework-free, consumed by every `taleus-app` target), `taleus-sereus` (Taleus on Sereus: each tally a strand, the `StoreProvider` every host hands the engine over a running cadre node), `taleus-node` (always-on trading service, a client of the cadre), `taleus-app` (client application(s); an [appeus](packages/taleus-app/appeus/README.md) project — design surface in `packages/taleus-app/design/`, generated targets in `packages/taleus-app/apps/<target>/`, framework TBD), `tallysim` (platform-neutral tally-network simulator: seeded network generators + whole-graph routing oracle + experiment runner/CLI; measures how connected a network must be before payments route — see `packages/tallysim/docs/design.md`; simulator behaviour can also be checked end-to-end through the `tallysim-server` MCP server — wired in `.mcp.json`, built by `yarn build` — where an agent can generate a network, drive a payment, inject faults and read the outcome one tool call at a time), `tallysim-viewer` (a static, server-less browser dev tool that draws a simulated tally network and animates a payment search spreading across it; headless core is unit-tested, rendering is Vite + graphology/sigma + uPlot — see `packages/tallysim-viewer/docs/design.md`). Root scripts `yarn build` / `yarn test` / `yarn lint` delegate to workspaces.
- `web/` — static public site (`sereus.org/taleus`) + `publish.sh`; same shape as `../chat/web`.
- `contracts/` — tally contract documents sereus.org publishes ([Stroc](../../stroc) format) + `publish.sh` into the shared sereus.org Stroc catalog. Tallies reference them by CID only.
- Docs are timeless (describe the intended system); outstanding work lives in `tickets/`, not in doc TODO sections.

## Sibling workspaces (reference/debug)

- `../sereus` — platform (cadres, strands, formation). Start with its `docs/architecture.md`.
- `../quereus` — SQL engine executing the sApp schema (declarative constraints, `verify()`).
- `../optimystic` — distributed storage/transaction layer.
- Upstream references: [MyCHIPs](https://github.com/gotchoices/mychips) (concepts, `schema/tallies.wmt` for trading variables), [ChipNet](https://github.com/gotchoices/chipnet) (lift route discovery + consensus).

## General

- Lowercase SQL reserved words (e.g., `select * from Table`)
- No inline `import()` unless dynamically loading
- Don't create summary docs; update existing docs
- Stay DRY
- No lengthy summaries
- No backwards compat yet
- Use yarn
- Prefix unused args with `_`
- Brace `case` blocks if any consts/vars
- Prefix unused promise (micro-task) calls with `void`
- ES Modules
- Not type lazy — avoid `any`
- Don't eat exceptions w/o at least logging; exceptions exceptional, not control flow
- Small single-purpose functions/methods. Decomposed sub-functions over grouped code sections
- No half-baked janky parsers; use full parser or brainstorm another way w/ dev
- Think cross-platform (browser, node, NativeScript, etc.)
- .editorconfig has formatting (tabs for code)

Start w/ [`docs/index.md`](docs/index.md) then [`docs/architecture.md`](docs/architecture.md) to come up to speed, then read + maintain docs along w/ work.

## Editorial Comments
The user may edit comments into markdown files for agent consumption using the form:
<!--EC -->
When present, follow the enclosed instructions and/or integrate relevant content into the document where appropriate and then remove the comment.

## Caveman

Respond terse like smart caveman. All technical substance stay. Only fluff die.

Rules:
- Drop: articles (a/an/the), filler (just/really/basically), pleasantries, hedging
- Fragments OK. Short synonyms. Technical terms exact. Code unchanged.
- Pattern: [thing] [action] [reason]. [next step].
- Not: "Sure! I'd be happy to help you with that."
- Yes: "Bug in auth middleware. Fix:"

Switch level: /caveman lite|full|ultra|wenyan
Stop: "stop caveman" or "normal mode"

Auto-Clarity: drop caveman for security warnings, irreversible actions, user confused. Resume after.

Boundaries: code/commits/PRs written normal.

## Tickets (tess)

This project uses [tess](tess/) for AI-driven ticket management (unless an individual package is structured otherwise).
Read and follow the ticket workflow rules in tess/agent-rules/tickets.md.
Tickets are in the [tickets/](tickets/) directory.

## Developer-owned files

These state the developer's design or the developer's reading of results. Ticket agents **must not edit, move or
delete** them, even when a ticket seems to call for it. Report a needed change in the ticket's output instead.

- [`docs/lift-model.md`](docs/lift-model.md) — the lift model's assumptions, rules and claims (the spec under test)
- [`packages/tallynet/docs/design.md`](packages/tallynet/docs/design.md) — while the settlement redesign is open
- [`packages/tallynet/docs/lift-rules.md`](packages/tallynet/docs/lift-rules.md) — the lift rule-set language
- [`packages/tallynet/formal/findings/summary.md`](packages/tallynet/formal/findings/summary.md) — the
  reconciled findings, including the section written for ChipNet's author
- [`packages/tallynet/formal/audit/`](packages/tallynet/formal/audit/) — the independent audit model
- Backlog tickets marked **"Worked by the developer with the agent, not by the tess runner"**

Formal-model tickets may **add** results to the topic files in `packages/tallynet/formal/findings/` and rows to
`findings/runs.md`; they must not rewrite earlier sections.

## Code search (tess)

**First tool** for any "where / how / why" question about this codebase: the local code-aware index wired to `mcp__code-search__*`. Reach for `grep`/`Glob` only when you already know the exact filename or literal string. Pick the right sub-tool — they are not interchangeable.

**Decision rule:**

- Query is identifier-shaped (any single symbol, camelCase, snake_case, or a list of names like `fooBar bazQux`)? → `find_references`.
- Query is prose ("where do we evict pages", "what handles JWT refresh", you don't yet know the identifier)? → `search_code`.
- About to run more than one `grep` to reconstruct context? → run `search_code` first instead. That is the moment it pays off, even when you already know an identifier.

`search_code` embeds the query as natural language. Identifier-bag queries can still work when the identifiers co-locate in real code, but prose phrasing is more reliable. If `search_code` returns a weak-top warning, the relative-percentage ranking is unreliable — switch to `find_references` or rephrase as prose, do **not** trust the ordering on noisy results.

**Tools:**

- `search_code(query, k?, path_filter?)` — semantic search. Scores are relative within each result set, not absolute. `k` defaults to 5 (max 50) — raise it for broad sweeps, lower it when you know the top hit is enough. `path_filter` is a SQL LIKE pattern, e.g. `"packages/lamina/%"`.
- `find_references(symbol, max?, path_filter?)` — literal substring; `|` ORs alternatives (`Foo|Bar`). Returns every hit (capped by `max`, default 50, max 500). This is the indexed replacement for `grep` on identifiers.
- `read_chunk(path, start_line, end_line)` — expand a snippet from either tool without a separate `Read`.

**Fallbacks:**

- Use `grep`/`Glob` only for filename patterns, regex with anchors/lookarounds, or when you need *every* literal hit (the index is chunk-granular and may miss adjacent matches inside one chunk).
- Never fall back to `grep` when `find_references` would suffice — it's strictly slower and pulls more bytes.

**What's indexed:** project source files tracked by git, minus `node_modules/`, `dist/`, `build/`, `.git/`, `tickets/`, `team/`, `docs/`, and a few cache dirs. If a query about prose-heavy material (long-form architecture docs, design notes, READMEs in nested folders) returns nothing, the file may be outside the indexed set — fall back to `Read`/`Glob` for those paths. Projects can override the filter via `tickets/index-config.json` (see tess README § Customize what gets indexed).
