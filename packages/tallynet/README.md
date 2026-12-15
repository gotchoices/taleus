# tallynet

Lift protocol library for Taleus: route discovery across the tally graph and atomic promise/commit of a lift across many tally strands. A port of [ChipNet](https://github.com/gotchoices/ChipNet), extended for tallies kept in different denominations.

**Status:** scaffolded. The package builds, tests and lints, and ships the shared primitives the discovery and consensus engines are built on: the crypto ports (`src/crypto.ts`), self-expiring session codes (`src/session-code.ts`), edge nonces (`src/nonce.ts`), the canonical digest (`src/digest.ts`), step sequencing (`src/sequencing.ts`) and the rule engine (`src/rule.ts`). The discovery and consensus engines are built through the later tess tickets below.

- [docs/design.md](docs/design.md): what TallyNet is, its boundaries with `taleus-core`, the changes from ChipNet, the multi-denomination extension, and the testing approach.
- [docs/chipnet-review.md](docs/chipnet-review.md): the upstream ChipNet (and ChipCrypt, ChipCryptBase, ChipCode) assessment: architecture, data model, verified defects, unbuilt features.
- [docs/lift-rules.md](docs/lift-rules.md): the lift rule-set language — the design rationale, examples and analysed designs.
- [docs/rule-language.md](docs/rule-language.md): the normative reference for that language (`tallynet.rules/0`, draft): every document key, term, condition, licence field and rank form, with its types and DAG-CBOR encoding.
- [docs/integration.md](docs/integration.md): the consumer hand-off for lift integration — the byte conventions `taleus-core` transcribes, the chit-proof data model and the authentic-layer signed-fact preimage, and the three chit-proof read-outs the engine and schema re-check each chit with (`chitProofAuthentic` / `chitProofSufficient` / `chitVerdict`, exported from `src/ruleset/chit-proof.ts`).

**Settlement.** A stuck lift settles through `src/settlement/` — the fact-driven settlement node plus a CID-selected driver (`src/settlement/drivers/`: payee-decides, escalation-ladder, repairable-release) over the generic rule-set evaluator, so the settlement decision is pluggable per lift. The single hard-coded voter-majority classifier in `src/consensus/participant.ts` (`getRecordState` and its act path) is the **legacy** settlement model, tagged for removal once `taleus-core` migrates onto the settlement node; see [docs/integration.md](docs/integration.md) § What the engine must build.

## Work queue (tess)

Tickets live in the repo's [`tickets/`](../../tickets/) folder and are run with [tess](../../tess/README.md):

| Stage | Ticket | What |
|---|---|---|
| ✅ done | `1-tallynet-scaffold` | Package skeleton, crypto ports, session codes, nonce, canonical digest, sequencing helpers, rule engine |
| plan | `2-tallynet-discovery` | Unidirectional discovery port with fixes and durable/in-flight state split |
| plan | `3-tallynet-consensus` | Promise/commit state machine rewrite |
| plan | `4-tallynet-bind-taleus-core` | Replace `taleus-core`'s ChipNet stand-ins with TallyNet; rename sweep. Single-denomination lifts work end to end after this |
| plan | `5-tallynet-multi-denomination` | Hop-context negotiation, return-path conversion |
| plan | `6-feat-multi-referee-consensus` | Taleus schema verifies a referee set + majority, not one referee |
| backlog | `feat-tallynet-lift-identity-options`, `feat-tallynet-routing-hints`, `feat-tallynet-trust-query`, `feat-tallynet-bidirectional-search`, `debt-tallynet-query-economics` | Deferred protocol features |

After that come the existing `feat-taleus-node-service` (the always-on agent) and `feat-portfolio-app-wiring` (quotes and lift journal at runtime).
