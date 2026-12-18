# Lift rule-set language reference (`tallynet.rules/0`, draft)

A **lift rule set** is a small machine-readable document that tells each party's lift engine how to conduct
and judge one lift: which signed facts the lift uses, who may sign each and when, which facts decide the lift's
outcome, what a tally's value is, and the maximum times the parties sign up to. Its content hash (a CID) is its
only name; there is no registry. [`lift-rules.md`](lift-rules.md) is the **design rationale** — why the language
is shaped this way, with examples and the analysed designs. This file is the **reference**: one exact entry per
document key, term, condition, licence field and rank form, with its arity, argument and result types, where it
may appear, what it means, and how it is encoded as DAG-CBOR. Where the two disagree, `lift-rules.md` is the
source of record for intent; this file notes the disagreement under [§ 6 Open](#6-open).

**Version rule.** There is one language and it is a **draft** until its first stable release. While a draft, the
`language` field reads `tallynet.rules/0` and every term, encoding rule — and therefore every CID — may change;
nothing outside this repository may rely on a draft CID, and the catalog regenerates them. The first stable
release is `tallynet.rules/1`, the first a node may depend on. A node tells from the `language` field alone
whether it can evaluate a rule set, and refuses one it cannot. Short-name prefixes follow the version (`tr0:`
for the draft, `tr1:` after release). See `lift-rules.md` § Encoding and CID.

**Encoding at a glance** (`lift-rules.md` § Encoding and CID; `src/ruleset/`):

- Bytes are **canonical DAG-CBOR**, the same encoder the signed records use (`src/digest.ts` `canonicalEncode`);
  the CID is CIDv1, codec `dag-cbor` (`0x71`), multihash `sha2-256` (`0x12`), rendered base32 lowercase.
- All numbers are **plain integers**; there are no floats. Fractions are `[numerator, denominator]` ratio pairs
  in lowest terms with a positive denominator. Durations are integer milliseconds.
- No `undefined`, no `bigint`, no non-plain objects (`Date`, `Map`, class instances). An absent optional field
  and an empty one encode identically (empty is dropped), so presence-as-empty can never change a CID.
- A rule set contains parameter **declarations** only, never parameter **values**, so one CID serves every lift
  that uses it.
- The model, canonical encoder and validator live in `src/ruleset/{model,expr,encode,canonicalize}.ts`; the
  parameter-value checker in `src/ruleset/{values,eval}.ts`.

---

## 1. Document keys

The rule set is a DAG-CBOR map. `req` = required; `opt` = optional. "Encoded as" names the carried shape.

| Key | Encoded as | Req | Meaning |
|---|---|---|---|
| `language` | string | req | Language version, e.g. `"tallynet.rules/0"`. |
| `requires` | string set | req | Building blocks a node must implement to take part; refuse the lift if any is unknown. |
| `optional` | string set | opt | Building blocks a node may ignore if unknown. |
| `facts` | entry set | req | The kinds of signed fact the lift uses. Each entry is a bare fact-name string or a single-key map carrying `extends`/`names` ([§ 3 Facts](#facts-lift-rulesmd--facts)). Keyed by fact name (a SET by key). |
| `deciders` | map (see below) | req | Who decides the lift outcome, and by what counts. |
| `licences` | map `fact → licence \| licence list` | opt | Who may sign each fact, under which key, and when ([§ 3 Licence fields](#licence-fields-lift-rulesmd--licences)). A list means **any one** of its licences authorises the fact (the "also:" shape of `lift-rules.md` A7 L1); the list is a SET and a one-element list collapses to the bare licence. |
| `conflicts` | set of pairs | opt | Unordered 2-element fact-name pairs no one may sign both of; a signer holding both is a proven double signer. Each member must name a listed fact; a fact never conflicts with itself. Each pair is sorted within itself, the pair list sorted by canonical bytes and de-duped, absent when empty. |
| `rank` | ordered list of rules | req | Ordered "if condition, then value" rules deciding a tally's value; first match wins ([§ 3 Rank rule form](#rank-rule-form-lift-rulesmd--facts-form-a-set--conflicts-and-alarms)). |
| `params` | map `name → declaration` | req | Declared parameters: type, scope, source, range, default ([§ 3 Parameters](#parameters-and-constraints-lift-rulesmd--parameters--constraints)). |
| `constraints` | expression set | opt | Conditions the parameter values must satisfy together. |
| `limits` | map `name → expression` | opt | Declared maximum times (parameterized), so parties know up front what they sign up to. |
| `ship` | expression | opt | The condition a node waits for before acting on the outside world (shipping goods, freeing held credit); advice to engines and apps, never checked by a validator. The document validator only checks it is a well-formed expression; because no validator evaluates it, clock predicates are permitted inside it (like a licence `expects`). |
| `prose` | CID string | req | CID of the Stroc lift contract (`lift-rules.md` § Two documents). |
| `checked` | CID-string set | opt | CIDs of formal specs/findings this rule set was checked against. |
| `supersedes` | CID string | opt | CID of the rule set this one revises (lineage, not authority). |
| `label` | string | opt | A human hint; **not** a name, carries no authority. |

Notes:

- **`deciders`** is modelled as `{ conditions: { <outcome>: <condition>, … }, order?: [<outcome>, …] }`. On the
  wire it is the **flat** `outcome → condition` map with the optional `order` key spliced in, so **`order` is a
  reserved outcome name** and a rule set declaring an outcome called `order` is rejected. `order` is the ORDERED
  tie-break list: when several outcome conditions hold, the first listed wins. Omitting `order` means the
  conditions are expected to be mutually exclusive over any one view (the order-free form). Outcome names are
  opaque `sym` strings; by convention `commit` and `void`.
- **Set** fields (`requires`, `optional`, `facts` (by fact key), `checked`, `conflicts` (within each pair and
  across pairs), each enum type's value list, `constraints`, and each fact's licence list) are sorted and
  de-duplicated at canonicalisation. **Ordered** fields (`rank`, `deciders.order`) keep their order — order is
  semantic there. Map keys are sorted by DAG-CBOR at encode time. This resolves the Open item in
  `lift-rules.md` § Encoding and CID ("whether to fix order inside lists"): yes — see
  [§ 6](#6-open) and `src/ruleset/canonicalize.ts`.
- **Defaults are omitted.** A written-out default and an absent field must not name two different rule sets, so
  canonicalisation drops a licence's `key: 'routine'` and `human: false`, a rank rule's `agreed: false`, a
  no-extras fact map (`{ "promise": {} }` collapses to `"promise"`), and a one-element licence list (`[L]`
  collapses to `L`).
- **The document validator collects.** `validateRuleSet(rs)` returns **every** violation (each with a `$`-rooted
  path), never throwing, whatever `rs` is; `validateStructure` (the gate `cidOf`/`encodeRuleSet` use) throws one
  error listing them all, one per line. The self-reference and well-formedness checks ([§ 4](#4-well-formedness-rules))
  run only once the document's shape is clean, so a shape-faulted document reports its shape faults first.
- CID strings (`prose`, `supersedes`, `checked[]`) are carried as **CBOR text**, not DAG-CBOR CID links (tag 42),
  and are normalised to their canonical text form. Switching them to CID links would change every rule-set CID
  (`src/ruleset/encode.ts`).

---

## 2. Expression encoding

Conditions and arithmetic are carried as **structured DAG-CBOR nodes, not strings** (`src/ruleset/expr.ts`), so
byte stability comes for free from DAG-CBOR's map ordering — there is no whitespace to normalise, and no text
parser (AGENTS.md forbids half-baked parsers). The docs write expressions in a YAML-like notation
(`and(all(promise, participant), …)`); each maps to one of five node kinds:

| Kind | Node | Carries |
|---|---|---|
| `int` | `{ k: 'int', v: <number> }` | Integer literal. Durations (integer ms) use this kind too. |
| `ratio` | `{ k: 'ratio', v: [<num>, <den>] }` | Exact rational, lowest terms, `den > 0`. |
| `bool` | `{ k: 'bool', v: <boolean> }` | Boolean literal. |
| `sym` | `{ k: 'sym', v: <string> }` | A bare symbol: a role (`participant`, `payee`), a fact kind (`vote.void`), the tally variable `e`, an outcome (`commit`), a phase (`vote`), a state or then-value (`committed`, `value`), a route constant (`routeLength`), an enum symbol. **Opaque** — never looked up in `params`. |
| `param` | `{ k: 'param', v: <string> }` | A reference to a declared parameter; its value is looked up at evaluation time. Must name a key of `params`. |
| `app` | `{ k: 'app', op: <string>, args: [<Expr>, …] }` | Operator application. The `op` is a **bare string** — the node shape is fixed (five kinds) but the operator vocabulary is open, so a new operator needs no new node kind. |

Worked mappings (from `src/ruleset/{examples,catalog}.ts`):

| Notation | Node |
|---|---|
| `position(e)` | `app('position', sym('e'))` |
| `|voter|` | `app('card', param('voter'))` |
| `ceil(|voter| / 2)` | `app('ceil', app('/', app('card', param('voter')), int(2)))` |
| `all(promise, participant)` | `app('all', sym('promise'), sym('participant'))` |
| `count(vote.void, voter) >= voidNeed` | `app('>=', app('count', sym('vote.void'), param('voter')), param('voidNeed'))` |
| `any(vote.commit, payee)` | `app('any', sym('vote.commit'), sym('payee'))` |
| `state(e) = committed` | `app('=', app('state', sym('e')), sym('committed'))` |
| `present(release(e))` | `app('present', app('release', sym('e')))` |
| `holds(giver(e), double(payee, vote))` | `app('holds', app('giver', sym('e')), app('double', sym('payee'), sym('vote')))` |
| `expiry + grace + step × position(e)` | `app('+', app('+', param('expiry'), param('grace')), app('×', param('step'), app('position', sym('e'))))` (left-associated) |
| `not <state(give(self)) = committed>` | `app('not', app('=', app('state', app('give', sym('self'))), sym('committed')))` |

**Role argument encoding — over a role vs over a member set** (the one place the encoding forks):

- A **fixed role** (`participant`, `payee`, `payer`) is a `sym`: `count(vote.void, participant)` →
  `app('count', sym('vote.void'), sym('participant'))`; `all(promise, participant)`,
  `any(vote.commit, payee)` likewise. `size(participant)` would be the count of a fixed role.
- A **parameterised member set** (`voter`, declared `type: member-set`) is a `param`:
  `count(vote.void, voter)` → `app('count', sym('vote.void'), param('voter'))`; its cardinality `|voter|` →
  `app('card', param('voter'))`.

**Facts with a tally argument** (`release(e)`, `abandon(e)`, `reverse(e)`, `timeout(e)`, …) are an `app` whose
`op` is the fact kind and whose single arg is the tally variable: `release(e)` → `app('release', sym('e'))`,
used inside `present(...)` / `holds(...)`. The `facts` list still carries the plain kind string (`"release"`,
`"abandon"`); the `(e)` appears in licence keys (`"release(e)"`) and conditions. `secede(arc)` →
`app('secede', sym('arc'))`; `link(i)` → `app('link', sym('i'))`.

**Settled by the vocabulary ticket** — the map form of a `facts` entry (`extends`/`names`), the licence `key`
and `human` fields, the rank-rule `agreed` tag, and the `conflicts` and `ship` document keys are all carried by
the model now (see their rows above), and the expression conventions that had no settled shape are fixed in
[§ 7 Settled encodings](#7-settled-encodings). The one `lift-rules.md` notation still without a carried shape is
the `heals` **record** reference ([§ 6](#6-open) item 1).

**Integers over 2^53.** The validator accepts them (durations and counts stay small, and any rounding is
identical for everyone, so the CID is stable). If a rule set ever needs integers that large, the check tightens
to reject the precision loss loudly — see the `NOTE` in `src/ruleset/canonicalize.ts`.

---

## 3. Terms

Legend for the **Where** column — the slots a term may appear in: **D** `deciders`, **Lr** licence `requires`,
**Le** licence `expects`, **R** `rank`, **C** `constraints`, **L** `limits`, **S** `ship`. Slots are drawn from
`lift-rules.md`; where it does not pin a term's placement, the natural slot is given and any doubt is flagged in
[§ 6](#6-open). Result types: **member**, **member-set**, **tally**, **int** (durations are int ms), **ratio**,
**bool**, **fact**, **state** (one of `pending | committed | void`).

### Roles and members (`lift-rules.md` § Roles)

| Term | Arity / args | Result | Where | Meaning |
|---|---|---|---|---|
| `payer` | — | member | D Lr R | The paying party. Has no `receive`. |
| `payee` | — | member | D Lr R | The paid party. Has no `give`; owns position-0 tally. |
| `participant` | — | member-set | D Lr R | Every party that promises the lift. |
| `voter` | — (a `member-set` parameter) | member-set | D Lr R C | The member set named in the lift that may vote; a declared parameter, carried as `param('voter')`. |
| `originator` | — | member | — | The party that proposes `lift`-scoped parameter values (`from: originator`); a role in the record. |
| `referee` | — | member-set | D Lr R | A delegate everyone accepted when they promised (e.g. a timekeeper), signing `receipt`/`expired`. Used throughout `lift-rules.md` (§ Facts, § Lift references, A5) but **not** formally enumerated in its § Roles — [§ 6](#6-open). |
| `giver(e)` | `e: tally` | member | D Lr R | The partner who gives value on tally `e`. |
| `receiver(e)` | `e: tally` | member | D Lr R | The partner who receives value on tally `e`. |
| `partners(e)` | `e: tally` | member-set | Lr R | Both partners of `e`; as a licence `by`, one signature per partner. `lift-rules.md` (Gaps 6) also writes this `either(e)` in a licence `by`. |
| `size(role)` | `role` | int | C | Number of members in a role, fixed when the lift forms. Encoded `app('size', sym('participant'))` — `size` over a **fixed role**'s `sym`, while `card` stays for a **member-set parameter**'s cardinality ([§ 7](#7-settled-encodings)). The constraint evaluator now takes a route member-count input (`ConstraintRoute.roleSizes`), so a fixed role's size **is** constraint-evaluable; at acceptance no route exists yet, so a `size(role)` constraint is **deferred** there and enforced later by the route-aware check. |
| `self` | — | member | Lr Le | In a licence, the member signing the fact being checked. |
| `nominator(x)` | `x: member (referee)` | member | Lr R | The participant that proposed referee `x`; named beside the referee in the record, signed by every promise. |
| `slot(i)` | `i: int` | member | Lr | The member at position `i` of a signing order the rule set fixes (route order, payee first). |

### Route terms and arcs (`lift-rules.md` § Route terms)

| Term | Arity / args | Result | Where | Meaning |
|---|---|---|---|---|
| `position(e)` | `e: tally` | int | D Lr R C L | Tally position: 0 for the payee's own tally, +1 per tally toward the payer. |
| `routeLength` | — (a `sym` constant) | int | C | Number of tallies on the route. |
| `seat(m)` | `m: member` | int | Lr R | A member's hops from the payee: `seat(payee) = 0`, `seat(giver(e)) = position(e) + 1`. Referees have no seat. |
| `anchor(x)` | `x: member` | int | Lr R | Where a double voter's harm is bounded: `seat(x)` for a participant, `seat(nominator(x))` for a referee. |
| `give(m)` | `m: member` | tally | Lr Le R | The tally where `m` gives value. The payee has no `give`. |
| `receive(m)` | `m: member` | tally | Lr Le R | The tally where `m` receives value. The payer has no `receive`. |
| `prev(e)` | `e: tally` | tally | D Lr Le R | The tally one step toward the payer. |
| `next(e)` | `e: tally` | tally | D Lr Le R | The tally one step toward the payee. |
| `arc(a, b)` | `a, b: member` | member-set | Lr R | The members from `a` to `b` along the route, both included; `a` is nearer the payee. Contiguous by construction, and must not be the whole route. |
| `internal(e, arc)` | `e: tally`, `arc` | bool | Lr R | Both partners of `e` are in the arc. |

**Non-existent terms are false.** A condition on a term that does not exist evaluates to **false**
(`lift-rules.md` § Route terms): e.g. the payer's `receive(payer)`, `prev(e)` of the payer's own tally, the
payee's `give(payee)`, `next(e)` of the payee's own tally. State this for every such reference rather than
treating it as an error.

### Facts (`lift-rules.md` § Facts)

A fact is signed by one member over the lift's immutable core. A step needing several people is **one fact per
signer, counted** — there is no multi-signature fact shape (`all(abandon(e), partners(e))` for "both partners
agreed"; `count(abandon, participant) >= abandonNeed` for "a majority agreed"). Each kind listed in `facts` is a
building block. The **Signer** column is the licence `by` role (the actual `by` is fixed per rule set; the
column gives the role the vocabulary intends). `(e)` = carries a tally argument; `(arc)` an arc; `(i)` a slot.

| Fact | Phase | Signer | Meaning |
|---|---|---|---|
| `promise` | lift | participant | A participant joins the lift. |
| `refuse` | lift | participant | A participant declines to join. |
| `vote.commit` | lift | voter | A voter decides to commit. One face of the vote pair. |
| `vote.void` | lift | voter | A voter decides to void. The other face of the vote pair. |
| `seal` | lift | participant | "I hold the full commit proof"; all participants' seals together are the lift's ship signal. |
| `convene` | lift | participant | A participant asks the others to settle a stuck lift by hand (the roll call). |
| `abandon` | lift | participant | A participant votes to end the whole lift at the null outcome. |
| `abandon(e)` | tally | partner of `e` | One partner agrees to end just this tally at the null outcome. |
| `release(e)` | tally | receiver(e) (varies) | The tally moves no value (timeout). |
| `reverse(e)` | tally | giver(e) | A committed tally's value is undone (recovery). |
| `reassert(e)` | tally | partner / receiver(e) | A released or reversed tally moves value again. |
| `confirm` | lift | payer | The payer confirms its own give is good. |
| `receipt` | lift | referee (timekeeper) | A timekeeper's dated statement that a commit was seen in time. |
| `expired` | lift | referee (timekeeper) | A timekeeper's dated statement that the deadline passed with no receipt. |
| `release-request` | lift | payer | The payer asks the route to release; signed once. `release(e)` licences may require it. |
| `timeout(e)` | tally | giver(e) | The giver times out a pending tally. |
| `stall(e)` | tally | partners(e) | Partners freeze a stuck tally; people settle it by hand. |
| `override(e)` | tally | partners(e) | Partners override a stalled tally (people's settlement). |
| `closed` | lift | participant | A participant accepts a void as closed. |
| `secede(arc)` | arc | member of arc | A member of a stretch of the route agrees to leave a stuck lift. |
| `link(i)` | lift | slot(i) | The slot-`i` signature in a sequential signing order. |

One more kind travels in a lift's facts but is **not** vocabulary: `vouch`, a tally partner's routine-signed
confirmation that a person-signed (`key: high`) fact of its neighbour's was signed with a person key registered
on their shared tally (`docs/integration.md` § 5 *Which check the settlement node runs*). The settlement node
produces it; no rule set licenses it. A `vouch` never counts as itself — it counts its confirmed statement in the
signer's name — so the name is **reserved** ([§ 4](#4-well-formedness-rules) rule 20). It is distinct from the
payer's own `confirm` above.

**Fact-entry fields** (`lift-rules.md` § Facts). A `facts` entry that carries them is a **single-key map** —
the key is the fact name, the value the extras: `{ "link(i)": { extends: "link(i-1)" } }`,
`{ "secede(arc)": { names: "member" } }`. A map entry with no extras canonicalises back to the bare string, so
the wire form of a plain fact never changes. The list is a set by fact key; the **same fact key listed twice
with different extras is rejected** (de-duplication must never silently drop meaning).

- `extends: <fact>` — a non-empty fact-name string: the fact carries the hash of the fact it extends, e.g.
  `link(i): { extends: link(i−1) }`; `complete(chain(link))` holds when every slot is filled and each link
  extends the one actually present at the slot before it. The facts still form a set; each points at its
  predecessor.
- `names: member` — literally the string `member`: the fact names a member (e.g. `secede(arc): { names: member }`
  for the party the signer believes is stuck). It proves nothing: **no condition may read it** (rule 15); apps
  show it to people.

### Conditions (`lift-rules.md` § Conditions)

Used in `deciders`, `licences` and `rank`. Every condition is about facts **present** in a set; there is no
negation over others' facts. Arity/args and the `app` `op` are given.

| Condition | `op` | Arity / args | Result | Meaning |
|---|---|---|---|---|
| `all(fact, role)` | `all` | fact: sym, role | bool | Every member of the role signed `fact`. |
| `any(fact, role)` | `any` | fact: sym, role | bool | Some member of the role signed `fact`. |
| `count(fact, role)` | `count` | fact: sym, role | int | Number of distinct members of the role that signed `fact` (used as `count(...) >= expr`). A member who signed both faces of a conflicting pair counts toward each, so a count only grows as facts arrive; in `deciders`, rule 21 ([§ 4](#4-well-formedness-rules)) keeps two such counts from both deciding. |
| `present(fact)` | `present` | fact | bool | The fact is present in the set held. |
| `holds(member, fact)` | `holds` | member, fact | bool | That member has the fact in hand (never "exists somewhere"). `fact` may be a condition (e.g. `holds(self, decided(commit))`). |
| `double(role)` | `double` | role | bool | A member of the role holds both facts of a conflicting pair (proof of equivocation). |
| `double(role, phase)` | `double` | role, phase: sym | bool | Narrows `double` to the two faces of one phase (`vote`, `timekeeping`, `link`, …). |
| `decided(outcome)` | `decided` | outcome: sym | bool | The `deciders` condition for that outcome holds over the facts present (`decided(commit)` is the full commit proof). |
| `state(e)` | `state` | e: tally | state | The lift's decision as it applies to the tally, used as `state(e) = <value>`; values `pending`, `committed`, `void` only. Tally facts (release, reverse, …) never change it — test them with `present(…)`. |
| `exists x in set: body` | `exists` | binding var: sym, set, body | bool | Bounded quantifier over a member set (e.g. `exists x in voter: …`). Encoded `app('exists', sym('x'), <set>, <body>)` — binding symbol first ([§ 7](#7-settled-encodings)). |
| `and(a, b, …)` | `and` | n-ary bool | bool | Conjunction. |
| `or(a, b, …)` | `or` | n-ary bool | bool | Disjunction. |
| `not(a)` | `not` | bool | bool | Negation — permitted in `expects` only, over the signer's own state (e.g. `not <my give committed>`); never as negation over others' facts ([§ 6](#6-open)). |

Clock predicates `after(t)` / `before(t)` are **`expects`-only** — see Licence fields.

### Arithmetic and time (`lift-rules.md` § Time and parameter expressions)

Integer arithmetic over parameters and route terms. Example: `expiry + grace + step × position(e)`.

| Op | `op` | Arity | Result | Notes |
|---|---|---|---|---|
| plus | `+` | 2 | int/ratio | |
| minus | `-` | 2 | int/ratio | Encoded op is ASCII `-` (U+002D), which both evaluators accept (`eval.ts`, `evaluator.ts`); `lift-rules.md` writes minus typographically as `−` (U+2212). The `sequential-signing` fixture encodes one (`link(i − 1)`), executed by the lift evaluator — [§ 6](#6-open). |
| times | `×` | 2 | int/ratio | "× by an integer": the constraint evaluator requires at least one **constant** integer factor (a literal or route term, never a parameter). `*` is accepted as a synonym. |
| divide | `/` | 2 | ratio | Used in `ceil(|voter| / 2)`. Not in the constraint evaluator's subset (used only in `deciders`). |
| ceiling | `ceil` | 1 | int | Round up (vote thresholds). Not in the constraint evaluator's subset. |
| cardinality | `card` | 1 | int | `|set|` — distinct members of a member set, e.g. `card(voter)`. |
| compare | `<` `<=` `>` `>=` `=` `!=` | 2 | bool | Exact comparison (ratios compared exactly, no float drift). |

Two evaluators read these ops, and they cover different subsets (see [§ 5](#5-evaluation-outputs)): the
**constraint evaluator** (`src/ruleset/eval.ts`, built) evaluates only
`+ - × * < <= > >= = != and or card size position routeLength` and reports anything else as a reason rather than
silently passing it; the **lift evaluator** (behind `deciders`/`licences`/`rank`, the evaluator ticket) reads the
full condition vocabulary (`count`, `all`, `holds`, `state`, `decided`, `ceil`, `/`, …). `lift-rules.md` § Time
and parameter expressions lists only `+ − × comparisons`; `ceil` and `/` are in use (ChipNet) and belong to the
lift evaluator — [§ 6](#6-open).

### Licence fields (`lift-rules.md` § Licences)

A licence says who may sign a fact, with which key, and when. `licences` maps a fact name (its licence key, e.g.
`"release(e)"`) to a licence object. `by` is required; the rest optional.

| Field | Type | Meaning |
|---|---|---|
| `by` | expression → role/member | Who may sign: one signature per member of the role (`payee`, `participant`, `receiver(e)`, `partners(e)`, …). |
| `key` | `routine` \| `high` | `routine` (default: the node's everyday signing key) or `high` (a key the person keeps apart from the always-on node). The default is omitted at canonicalisation. |
| `human` | bool | `true` if the step is a person's choice: the engine never signs it on its own; an app offers it to the person. Default `false`, omitted at canonicalisation. |
| `requires` | expression → bool | Checked by every validator — the writer's engine before it signs, each reader's engine as the chit arrives, any observer from the stored rows — against signed facts present in the set. The tally schema checks only the proof's signatures (the authentic layer, § 8); it never evaluates `requires`. |
| `expects` | expression → bool | Checked **only by the signer** before it signs, on its own knowledge: its clock (`after(t)`, `before(t)`), the absence of something, its own risk, its own tally state (`my give …`). Validators **never** evaluate these; with no master clock they could not. |

**Checking a high key.** A `high` fact is signed with a person key: one the person registered on a tally they
hold, never the always-on node's key. A validator can check a signature only against a key it has, and only a
member's tally partners hold the person keys registered on their tallies (a member may register several). So a
raw `high` fact never counts, not even on its signer's own node. The signer's **tally partner** on the route
checks the key against their shared tally and, when it is registered there, signs a routine `vouch` fact naming
the member's statement and that tally ([Facts](#facts-lift-rulesmd--facts) above). Every node counts the
statement as the signer's `high` fact iff a well-placed `vouch` of it is present — routine-signed by a partner
across a route tally that joins the partner to the signer (`countedFacts`, `src/ruleset/confirmation.ts`); two
partners vouching for one statement count it once. No lift carries a person key and no rule set names one —
`promise` names no key. A false `vouch` is signed and attributable to the partner that signed it, and a partner
can vouch only for its own neighbour. `key` and `human` are separate: a step can be a person's choice under the
routine key, and a high key can guard a step software takes on the person's prior instruction.

### Rank rule form (`lift-rules.md` § Facts form a set; § Conflicts and alarms)

`rank` is an ORDERED list of "if condition, then value" rules; the **first match wins**, and the list is never
reordered. A rule is one of:

- `{ if: <condition>, then: <value> }` — if the condition holds over the facts present, the tally takes `<value>`.
- `{ else: true, then: <value> }` — the catch-all; must be the form of the last rule. `lift-rules.md`'s bare
  `rank: [lift-outcome]` is the single catch-all `{ else: true, then: 'lift-outcome' }`.

`then` is a value `sym`: `value` (the tally moves its chit value), `none` (moves nothing), `lift-outcome` (take
the lift's own outcome), `void`. A rule has **either** `if` **or** `else`, not both and not neither.

- **`agreed` tag.** `lift-rules.md` tags a rank rule `agreed` to mark an outcome the parties signed to together
  (a full set of seals, a decided `abandon`, both halves of an `abandon(e)`): a later proof then raises an alarm
  for people instead of changing the value. Encoded as `agreed: true` on an **`if` rule only** — an agreed
  outcome always has a condition, so `agreed` on an `else` rule is rejected with a targeted message. Absent and
  `false` are the same rule set (`false` is omitted at canonicalisation). Rule 18 ([§ 4](#4-well-formedness-rules))
  is enforced against it.

### Conflicts and the alarm (`lift-rules.md` § Conflicts and alarms)

- **`conflicts`** lists pairs of facts that contradict each other (e.g. `[seal, abandon]`). An engine never signs
  a fact that conflicts with one it has signed; a member holding both is a proven double signer, and
  `double(role)` counts it. The two faces of a vote (`vote.commit`, `vote.void`) are **always** a pair.
- **No first-come rule.** When both facts of a contradiction are present, the `rank` order picks the value, the
  same for everyone — there is no "the first one stands".
- **`agreed` outcomes stay put.** No rank rule whose condition rests on a double signature (a `reverse`, a
  `double(…)`) may stand **above** an `agreed` rule. A proof arriving after an agreed outcome changes nothing
  automatically; it raises an alarm.
- **Alarm.** When the fact set holds a contradiction (a double signer, or two `agreed` outcomes both present),
  the evaluator reports an **alarm** alongside the value, naming the signers. The alarm moves no value; it is
  what an app shows a person, and the signed facts are the evidence for the tally contract's remedy.

### Parameters and constraints (`lift-rules.md` § Parameters, § Constraints)

Each parameter is declared inside the hash; its **value** comes from outside the hash and rides the
promise-signed record core bound to the rule set CID (except `node` scope, which is each member's own and never
signed). A declaration is a map:

| Declaration field | Type | Meaning |
|---|---|---|
| `type` | scalar or `{ enum: [sym, …] }` | `int`, `ratio`, `duration`, `member-set`, `bool`, or an enumeration of symbols. |
| `scope` | `lift` \| `hop` \| `node` | `lift`: one value per lift. `hop`: one per tally (e.g. a per-position deadline). `node`: each member chooses its own within the declared maximum; not signed into the record. |
| `from` | `originator` \| `each` | `originator` proposes; `each` member supplies its own. |
| `range` | `[low, high]` | Inclusive bounds a proposer may choose within. Not supported for `bool`, `member-set` or enum types. A node may accept a narrower range for itself. |
| `default` | a value of `type` | The value a missing optional parameter falls back to. |

A parameter is **required** when `from: originator` and it has no `default`; otherwise it is optional (falls back
to `default`, or is supplied per member later for `node`/`each`).

**Constraints** are conditions on the parameter values (sorted set of expressions). They may use route terms
(`position(e)`, `routeLength`) and role sizes, known once the route is found and before anyone promises. A
constraint using `position(e)` must hold for **every** position `0 .. routeLength − 1`. Examples:
`step > deliveryBound`; `grace < expiry`; `2 × abandonNeed > size(participant)` (a strict majority).

**What may not be a parameter.** Anything that changes the safety class — who decides, what outranks what, what
counts as proof — lives inside the hash, not as a parameter (`lift-rules.md` § Parameters). A knob like "commit
wins or void wins" would let one CID cover designs with different safety. Proof-strength variants
(`equiv-any`, `equiv-submajority`, `void-set`) are therefore distinct rule sets, not an enum parameter
(`lift-rules.md` Gaps 5).

### Lift references (`lift-rules.md` § Lift references)

A lift that heals another (completing a stuck lift by a separate payment) names it in its own **record** (not in
the rule set map), signed with the rest of the record by every `promise`:

```
heals: { lift: <lift id>, winner: member, loser: member }
```

A rule set governs one lift, so the reference is read only by the healing lift's own rules and by people; the
healed lift's facts do not change. `winner` and `loser` are members of the healing lift. **Not yet encoded** —
`heals` has no field in the model (`lift-rules.md` Gaps 6 lists the cross-lift reference as a new term, its
effect unmodelled); see [§ 6](#6-open).

---

## 4. Well-formedness rules

Static rules a validator of a rule-set **document** applies (not the per-lift evaluation, [§ 5](#5-evaluation-outputs);
not the parameter-value check, which runs against a proposer's values). Each cites its source. Rules whose source
is the code resolve an Open item in `lift-rules.md` and are noted as such.

1. **`language` present and understood.** The `language` string names a version the node can evaluate; a node
   refuses one it cannot (`lift-rules.md` § Encoding and CID).
2. **Key set.** The required keys `language`, `requires`, `facts`, `deciders`, `rank`, `params`, `prose` are
   present; unknown top-level keys are rejected (`lift-rules.md` § The rule set document; `src/ruleset/canonicalize.ts`).
3. **Integers and ratios.** Every number is a plain integer (no floats — fractions use `ratio`; no `bigint`);
   every `ratio` has a non-zero denominator and reduces to lowest terms; durations are integer ms; negative zero
   is rejected (`lift-rules.md` § Encoding and CID; `src/ruleset/canonicalize.ts`).
4. **CID strings parse.** `prose`, `supersedes` and each `checked` entry parse as a CID
   (`lift-rules.md` § The rule set document; `src/ruleset/canonicalize.ts`).
5. **`order` reserved.** No declared outcome is named `order` (the wire shape of `deciders` splices `order` into
   the flat outcome map); every `deciders.order` entry names a declared outcome
   (`lift-rules.md` § The rule set document; `src/ruleset/{model,canonicalize}.ts`).
6. **Parameter references resolve.** Every `param` node — in `deciders.conditions`, `licences.*.by`/`requires`/
   `expects`, `rank[i].if`, `constraints`, `limits` — names a key of `params`
   (`lift-rules.md` § Parameters; `src/ruleset/canonicalize.ts`).
7. **Rank shape.** Each rank rule has either `if` or `else` (not both, not neither); a catch-all's `else` is
   literally `true` (`lift-rules.md` § Facts form a set; `src/ruleset/{model,canonicalize}.ts`).
8. **Ranges only where meaningful.** A `range` is rejected on `bool`, `member-set` and enum types; an enum type
   lists at least one symbol (`lift-rules.md` § Parameters; `src/ruleset/canonicalize.ts`).
9. **Set vs ordered lists.** Set-like lists (`requires`, `optional`, `facts`, `checked`, each enum's values,
   `constraints`) are sorted and de-duped; `rank` and `deciders.order` keep their order. This resolves the Open
   item in `lift-rules.md` § Encoding and CID ("whether to fix order inside lists") — decided in
   `src/ruleset/canonicalize.ts`.
10. **Values never in the document.** A rule set contains parameter declarations only, never parameter values, so
    one CID serves every lift (`lift-rules.md` § Encoding and CID, § Parameters).
11. **Nothing that changes the safety class is a parameter.** Who decides, what outranks what, and what counts as
    proof are inside the hash, not knobs (`lift-rules.md` § Parameters).
12. **No arrival-order condition.** No condition depends on arrival order ("first to settle stands", "first face
    seen") — facts form a set and order is never recorded (`lift-rules.md` § Facts form a set, Gaps 1).
13. **No absence-testing condition.** No validator-checked condition tests the absence of a fact; absence is
    replaced by agreed timeouts and signer-only `expects` (`lift-rules.md` § Facts form a set, Gaps 2).
14. **`expects`-only terms stay in `expects`.** Clock predicates (`after`, `before`), absence tests, and
    "my …" self-state conditions never appear in `requires`, `rank` or `deciders` — only in `expects`, which no
    validator evaluates (`lift-rules.md` § Licences). *Decidable part enforced* (`src/ruleset/canonicalize.ts`):
    an `after`/`before` op is rejected in **every** expression slot except a licence `expects` and `ship` — the
    two slots no validator ever evaluates. Absence tests and self-state conditions have no detectable node shape
    (the operator vocabulary is open), so the rest of the rule stays a design obligation.
15. **`names` is never read.** No condition reads a fact's `names` field; it proves nothing and is shown only to
    people (`lift-rules.md` § Facts). *Enforced conservatively* (`src/ruleset/canonicalize.ts`): the only
    mechanical way to read it would be an `app` op spelled `names`, which is rejected in every validator-read
    slot (`expects` and `ship` exempt, as in rule 14).
16. **Person-signed facts count through the tally partner.** A `key: high` fact counts only through a
    well-placed `vouch` signed by the signer's tally partner on the route, which checked the key against the
    person keys registered on their shared tally; a raw `high` fact never counts (§ Licences *Checking a high
    key* above). *Not a document check:* the rule reads the lift's facts and route tallies, not the rule set, so
    it is enforced by the one admission rule every condition counts through (`countedFacts`,
    `src/ruleset/confirmation.ts`) and by the settlement node's routing of high facts (`docs/integration.md`
    § 5 *Which check the settlement node runs*), not by the rule-set document validator.
17. **The vote pair conflicts.** `vote.commit` and `vote.void` are always a conflicting pair, whether or not
    `conflicts` lists them (`lift-rules.md` § Conflicts and alarms). *Enforced shape*
    (`src/ruleset/canonicalize.ts`): every `conflicts` member names a listed fact, no self-pairs, exact pair
    arity. The pair format has no negation, so a rule set **cannot deny** the implicit vote pair — listing it
    explicitly is accepted and canonicalises like any pair; there is nothing further to check statically.
18. **No double-signature rank above an `agreed` rule.** No rank rule whose condition rests on a double signature
    (a `reverse`, a `double(…)`) may stand above a rule tagged `agreed` (`lift-rules.md` § Conflicts and alarms).
    *Enforced* (`src/ruleset/canonicalize.ts`): above the last `agreed` rule, any non-agreed `if` rule whose
    condition tree contains a `double(…)` or a `present(reverse…)` anywhere is rejected, naming the agreed
    rule's index.
19. **`state(…)` takes only the lift-decision values.** `state(e)` is `pending | committed | void`
    (`lift-rules.md` § Conditions; [§ 5 State derivation](#state-derivation)); `released` and `reversed` are
    fact names, not states. *Enforced* (`src/ruleset/canonicalize.ts`): an `=`/`!=` comparing a `state(…)` app
    to the symbol `released` or `reversed` is rejected in every validator-read slot (`expects` and `ship`
    exempt, as in rule 14) — the rewrite is `present(release(…))` / `present(reverse(…))`.
20. **`vouch` reserved.** `facts` never lists `vouch`, the kind of a tally partner's confirmation of a
    person-signed fact ([§ 3 Facts](#facts-lift-rulesmd--facts)): the one admission rule (`countedFacts`,
    `src/ruleset/confirmation.ts`) drops every `vouch` fact, so a licensed one would never count. *Enforced*
    (`src/ruleset/canonicalize.ts`).
21. **Quorum-safe counts.** In `deciders.conditions`, a `count` of either face of a conflicting pair (the
    implicit vote pair of rule 17, or a declared `conflicts` pair) appears only as a *count threshold*
    `count(F, R) >= X`, outside any `not(…)` — any other spelling (`>`, a flipped `<=`, `=`, a negated `>=`) is
    rejected, so it cannot slip past the pairing below. For every two count thresholds in **two different outcomes** on the two faces of one pair,
    `count(F1, R1) >= X1` and `count(F2, R2) >= X2`:
    - `R1` and `R2` are the same role expression (the quorum argument needs one voter set);
    - `constraints` holds `X1 + X2 > card(R1) + T` (either operand order of each `+`), where `T` is a declared
      `int` parameter: the number of two-way voters the thresholds tolerate;
    - `constraints` holds `T >= 0` (a negative tolerance would loosen the bound below plain exclusivity).

    Why: `count` counts a two-way voter on both faces, so counts never fall — but then a commit quorum of `X1`
    and a void quorum of `X2` over `card(R)` voters overlap in at least `X1 + X2 − card(R)` voters, and only a
    two-way voter can sit in that overlap. Under the constraint the overlap exceeds `T`, so the two thresholds
    cannot both be met — in one view or across two — unless more than `T` voters signed both faces. Past `T`
    the union view can hold both outcomes, the tie-break of [§ 5](#5-evaluation-outputs) (`order`, else
    alphabetical) picks one deterministically, and each two-way voter raises a `double-signer` alarm. Source:
    `formal/findings/voting-rules.md` § 13.41 bound 2 (proved there under exclusion counting, where it is the
    no-split bound; under plain counting it is also the single-view bound). *Enforced* (`validateWellFormed`,
    `src/ruleset/evaluator.ts`) — deliberately not in `src/ruleset/canonicalize.ts`, so a document that breaks
    it still encodes and keeps its CID, and a node's acceptance policy refuses it. Not checked: two faces
    counted in the **same** outcome, and counts in `ship`, `expects` or `rank` (a rank rule is first-match per
    tally; no catalog rank rule counts both faces), nor `any`/`all` over a multi-member role on both faces in two
    outcomes (it splits even with honest voters; no catalog fixture does it). ChipNet's fixture (`chipnetRuleSet`,
    `src/ruleset/examples.ts`) is deliberately **not** well formed under this rule: it counts both vote faces
    against `ceil(|voter| / 2)` with no tolerance constraint — exactly its known even-voter split.

---

## 5. Evaluation outputs

What an evaluator reports from a rule set plus a fact set. Definitions only — the lift evaluator is the
evaluator ticket's to build; the constraint evaluator (which checks a proposer's parameter values against
`constraints`) is already in `src/ruleset/{eval,values}.ts` and is a **separate** concern.

| Output | From | Definition |
|---|---|---|
| **Lift outcome** | `deciders` | The outcome whose condition holds over the facts present; when several hold, `deciders.order` breaks the tie (first listed wins). With no `order`, the conditions are expected to be mutually exclusive in any one view (rule 21 guarantees it for vote counts within the declared tolerance); if several still hold, the alphabetically first wins and the outcome is flagged a tie. |
| **Per-tally value** | `rank` | The `then` value of the first rank rule whose `if` holds (or the catch-all): `value`, `none`, `lift-outcome` (take the lift outcome), or `void`. |
| **Licence validity** | `licences`, § Validity | For a signed fact carrying its proof, whether its licence `requires` holds over the facts present. `expects` is never checked by a validator. An honest engine never signs a chit whose proof fails this, and every reader re-checks on arrival, so a chit that fails it anyway is a detectable, attributable **alarm** (§ Validity in `lift-rules.md`) — not something the tally schema blocks, since the schema checks only authenticity (§ 8), never `requires`. |
| **Finality class** | § Facts form a set (Finality) | Whether any fact that outranks the current value can still legally be signed by anyone. Acting on a value (releasing credit, shipping) is safe only once it is final. Nothing ranked below a double-signature proof is strictly final (a double signature can always still appear); an `agreed` outcome stays put. |
| **Alarm** | § Conflicts and alarms | Raised when the set holds a contradiction (a double signer, or two `agreed` outcomes both present), naming the signers. Moves no value; it is the people-facing escalation and the evidence for the tally contract's remedy. |

Licence validity above is the **sufficiency** half (do the facts satisfy `requires`?). It presumes each fact
is authentic — signed by the key it names, bound to this lift — which is a separate, generic check over the
signed-fact preimage; see § 8 *The authentic layer*.

A chit proof is read through **two independent gates**, both pure and never-throwing read-outs in
`src/ruleset/chit-proof.ts`. The engine runs both — in the writer's engine before it signs, in each
reader's engine as the chit arrives, and in any observer; the tally schema runs only the **authentic**
gate (§ 8), never the sufficient one:

- **authentic** — `chitProofAuthentic`: every signed fact in the bundle really carries its signer's key
  over a preimage bound to this lift (§ 8 *The authentic layer*). A forged signature or a proof lifted from
  another lift fails here, with the faulty fact's signer named.
- **sufficient** — `chitProofSufficient`: the presented facts satisfy the chit's own licence `requires`
  (this section's *Licence validity*). The key-class demand (`key: high`) is part of this gate, so a
  routine-signed fact under a high licence is *authentic but insufficient* — the two gates are independent.
- **combined** — `chitVerdict`: authentic first, then sufficient, giving one `ok` verdict plus the
  attributable signer. It moves no value; an `ok: false` verdict is what an app shows a person and what the
  dispute file records (a caller shapes it into an `Alarm`, § Conflicts and alarms; this read-out never
  duplicates `alarms()`).

**Guarantees proved once for the language** (`lift-rules.md` § Guarantees): **convergence** (values are a
function of the fact set and the rank always picks one winner, so nodes holding the same facts compute the same
values); **finality is computable** (from the licences and rank, an evaluator can tell whether any outranking
fact can still be signed); **decidability** (every condition and constraint is checkable in bounded time, so every engine and
observer reaches a verdict from the same rows).

### Finality and the ship test

The forward-looking layer (`src/ruleset/finality.ts`) grades each tally value by whether a not-yet-present
fact could still change it. Three classes: **`final`** (no signable fact outranks it; safe to act on),
**`final-unless-double`** (only a path through a double signature could change it — always possible in
principle, so this is the ceiling for any value a `reverse` rule can outrank, per rule A21), and
**`provisional`** (an ordinary honest signing, or a short sequence of them, could still outrank it).

- **The frontier is `expects`-free and clock-free.** A candidate fact is *signable* when some licence's
  `requires` holds over the current set and the signer has not already signed it or a conflicting face.
  `expects` is the signer's own clock and risk — the record cannot judge ripeness, so a deadline-gated step
  reads *possible* the moment its `requires` holds. Finality never leans on "the deadline hasn't passed".
- **An `agreed` value short-circuits to `final`.** A value set by a rank rule tagged `agreed` stays put;
  a double-signature proof arriving later raises an alarm instead of moving the value (§ Conflicts and
  alarms of `lift-rules.md`).
- **Double-backed changes are detected by rule 18's walker.** A change is graded `final-unless-double`
  rather than `provisional` when the path to it passes through a byzantine (self-conflicting) signing, a
  licence whose `requires` rests on `double(…)`, or a `reverse` fact — or when the rank rule it lands on
  itself rests on a double signature.
- **The search is bounded.** The grading explores fact-set extensions a few signings deep (depth 3: the
  longest honest outranking path in the catalog — a convene, then both partners' per-tally abandons). A
  value whose cheapest outranking coalition needs more signings than the bound would read too final; the
  bound is a named constant to raise if a catalog design ever needs it.

The **ship test** is the declared `ship` condition evaluated engine-side (advice only — no validator checks
it; clock terms read false). The payee's three states (the lift view's Alternative Path G,
`packages/taleus-app/design/stories/mobile/32-a-lift-needs-me.md`) compose from these outputs: **safe to
ship** = outcome decided `commit` and the ship test holds; **not yet** = outcome undecided or the ship test
not yet met; **failed, do not ship** = outcome decided `void` (the tally value moves nothing). A rule set
that declares no `ship` makes the test `null`; the lift status's fallback then reads the payee's incoming
tally — safe once its `moves` is `final`, or `final-unless-double` with every undo path needing a new double
signature by the payee itself (`tallyFinalityDetail`'s `undoNeeds`; `integration.md` § 6, the `ship` row).

### State derivation

`state(e)` is the **lift's decision as it applies to tally `e`**, and nothing else — one of `pending`,
`committed`, `void` (`lift-rules.md` § Conditions pins this). The evaluator (`src/ruleset/evaluator.ts`)
derives it per tally `e`:

- **`committed`** — the lift's commit condition holds (`decided(commit)` over the facts present) **and** both
  of `e`'s partners signed `promise` — the "carries its commit chit" test: the tally itself participated, not
  merely the lift around it.
- **`void`** — `decided(void)` holds over the facts present.
- **`pending`** — otherwise.

When both outcomes are decided over one fact set, `deciders.order` breaks the tie (no order declared ⇒ commit
wins, matching the lift outcome's alphabetical `held[0]`).

Tally facts (`release(e)`, `reverse(e)`, `reassert(e)`, …) **never change the state**: a rule tests them with
`present(…)`, and the `rank` decides what they mean. A `state(x) = released` or `state(x) = reversed`
comparison is a well-formedness error (those are fact names, not states) — the validator rejects it in every
slot it evaluates. Like every evaluator output, the derivation is a pure function of the fact set — two nodes
holding the same facts derive the same state.

---

## 6. Open

Ambiguities and contradictions found in `lift-rules.md` (which is developer-owned and unchanged) while writing
this reference, each with the reading this reference adopts. These are repeated verbatim in the review handoff
for the developer.

1. **Document keys and fields present in `lift-rules.md` but not yet in the model.** **Closed by the vocabulary
   ticket** for every rule-set key and field: `conflicts`, `ship`, licence `key`/`human` (and the licence-list
   any-of form), the rank-rule `agreed` tag, and the map form of a `facts` entry (`extends`, `names`) are all
   carried by `src/ruleset/{model,canonicalize}.ts` now — see their entries in [§ 1](#1-document-keys) and
   [§ 3](#3-terms); well-formedness rules 15, 17 and 18 (and the decidable part of 14) are mechanically
   enforced ([§ 4](#4-well-formedness-rules)). **Still open:** the `heals: { lift, winner, loser }` **record**
   reference (§ Lift references); `RuleSet` has no `heals` field and the lift record is out of this model's
   scope.

2. **`size(role)` op spelling and role-size in constraints.** `|voter|` (cardinality of a `member-set`
   parameter) is encoded `card(param('voter'))` (the fixtures do this). `size(participant)` — the size of a
   **fixed role** — appears in a constraint (`2 × abandonNeed > size(participant)`). **Settled**
   ([§ 7](#7-settled-encodings)): the op spelling is `size` over a fixed role's `sym`
   (`app('size', sym('participant'))`), while `card` stays for a member-set **parameter**'s cardinality.
   **Closed:** the constraint evaluator now takes a route member-count input (`ConstraintRoute.roleSizes`), so a
   fixed role's size is constraint-evaluable; at acceptance no route exists yet, so a `size(role)` constraint is
   deferred there and enforced later by the route-aware check once a route is chosen.

3. **`exists x in set: body`** (bounded quantifier, used in A3's `reverse` licence). **Settled**
   ([§ 7](#7-settled-encodings)): `app('exists', sym('<var>'), <set Expr>, <body Expr>)`, binding symbol first.

4. **`ceil` and `/`** are used in ChipNet's deciders (`ceil(|voter| / 2)`) but are absent from `lift-rules.md`
   § Time and parameter expressions (which lists only `+ − × comparisons`). **Reading:** both are `app`
   operators belonging to the lift evaluator (`deciders`/`licences`/`rank`), not the constraint evaluator; the
   § Time list understates the full condition vocabulary. The subtraction op's glyph also differs between the
   prose and the code: `lift-rules.md` writes minus as `−` (U+2212), but the shipped constraint evaluator
   (`src/ruleset/eval.ts` `ARITH_OPS`) accepts ASCII `-` (U+002D), while multiplication is the typographic
   `×` (U+00D7) in both the code and the fixtures. The `sequential-signing` fixture encodes a subtraction
   (`link(i − 1)`), which the lift evaluator executes via `rational.ts` (`ratSub`); no current test drives that
   fixture end-to-end — the `tallynet-rule-set-evaluator-tests` matrix ticket does. **Reading:** the encoded
   minus op is ASCII `-` (the only executable decision, matching `eval.ts`/`evaluator.ts`); the `×`/`-` glyph
   asymmetry is the developer's to settle.

5. **`not`.** `lift-rules.md` § Conditions does not list `not`, yet its § Licences `expects` examples use "not my
   give committed" and the shipped fixtures encode `app('not', …)`. **Reading:** `not` is permitted in `expects`
   only, over the signer's own state; never as negation over others' facts (§ Facts form a set: "no negation
   over others' facts").

6. **Terms used in examples/appendix but not defined in § Vocabulary.** **Reading** for each:
   - `lift outcome = void` (A10 `closed` licence `requires`) → `decided(void)` (the void decider condition over
     the facts present).
   - `commit-proof` / "the lift's commit condition held in full" (A6 `reassert`, Gaps 6) → `decided(commit)`, or
     expanded inline as the deciders' own commit condition (the `repairable-release` fixture expands it inline:
     `holds(self, and(all(promise, participant), any(vote.commit, payee)))`).
   - `my tally still pending` (A6 `timeout` `expects`) → a self-state condition in `expects`, e.g.
     `state(give(self)) = pending`; the exact tally binding (`e` vs `give(self)`) is unspecified and `expects`-only.
   - `no receipt signed` (A5), `no release on my give` (A7 L2a `confirm`), `I extend only one chain` (A10 `link`),
     `the lift is stuck past my limit` (A10 `secede`) → all `expects`-only prose over the signer's own knowledge
     or the absence of something; never validator-evaluated, so no checkable encoding is required. Their encoded
     form (opaque marker vs structured self-state) is unspecified.
   - `state(give(payer))` (A7 L2a) uses `give` + `state`, both defined — not undefined.
   - `vote.commit by payee` (A5 `receipt` `requires: holds(referee, vote.commit by payee)`) is the "fact signed
     by a named member" notation. **Settled** ([§ 7](#7-settled-encodings)):
     `app('by', sym('vote.commit'), <member Expr>)`, used inside `holds(...)`.
   - `referee` is used as a role in the YAML (A5 `by: referee`, `double(referee, timekeeping)`) but is not
     enumerated in `lift-rules.md` § Roles. **Reading:** treated as a role (the timekeeper/delegate), listed in
     the Roles and members table; its formal § Roles entry is the developer's to add.

7. **Non-existent terms are false.** A condition on a term that does not exist — the payer's `receive(payer)`,
   `prev(e)` of the payer's own tally, the payee's `give(payee)`, `next(e)` of the payee's own tally — is
   **false** (`lift-rules.md` § Route terms). Adopted as stated; no term here is invented.

8. **`order` tie-break vs A1's exclusivity constraint.** The `commit-wins` / `void-wins` fixtures add
   `deciders.order` to A1's conditions, but A1's constraint `commitNeed + voidNeed > |voter| + equivocators`
   makes the order inert while at most `equivocators` voters signed both ways — in one view or across views,
   since counts only grow (it breaks ties only past that tolerance). The summary
   table's "a proven commit flips a provisional void" reading would instead drop that first constraint.
   **Reading** (from `src/ruleset/catalog.ts`, "report, do not decide"): keep the literal appendix form and
   record the tension rather than resolving it.

9. **`lift-rules.md` § Encoding Open item is resolved in code.** "Whether to fix order inside lists … so two
   people who write the same rule set get the same CID" is decided: set-like lists sorted + de-duped, ordered
   lists untouched (`src/ruleset/canonicalize.ts`). The doc still shows it Open; it is developer-owned, so this
   reference records the resolution without editing it.

10. **Where left silent, "unspecified".** No semantics are invented here. Any placement or encoding
    `lift-rules.md` does not pin is marked unspecified above rather than guessed.

---

## 7. Settled encodings

Expression conventions the vocabulary ticket fixed, closing the [§ 6](#6-open) items noted at each. These are
conventions over the open `app` operator vocabulary — the validator does not special-case them (beyond the ops
rules 14/15 ban from validator-read slots); they exist so two people writing the same studied design produce the
same bytes and therefore the same CID.

- **Bounded quantifier** `exists x in set: body` → `app('exists', sym('<var>'), <set Expr>, <body Expr>)` —
  the binding symbol comes first. Closes § 6 item 3.
- **Fact qualified by its signer** (`vote.commit by payee`, `lift-rules.md` A5) →
  `app('by', sym('vote.commit'), <member Expr>)`, used inside `holds(...)`:
  `holds(referee, vote.commit by payee)` → `app('holds', sym('referee'), app('by', sym('vote.commit'), sym('payee')))`.
  Closes § 6 item 6's qualified-fact bullet.
- **Fixed-role cardinality** `size(role)` → `app('size', sym('participant'))`. `card` stays for a member-set
  **parameter**'s cardinality: `|voter|` → `app('card', param('voter'))`. Closes § 6 item 2: the constraint
  evaluator now takes a route member-count input (`ConstraintRoute.roleSizes`), so a fixed role's size is
  constraint-evaluable (deferred at acceptance, where no route exists yet).
- **Decided outcome** `decided(commit)` / `decided(void)` → `app('decided', sym('commit'))` /
  `app('decided', sym('void'))` (the outcome is a `sym`, per the `decided` row in [§ 3 Conditions](#conditions-lift-rulesmd--conditions)).
- **Chain completion** `complete(chain(link))` → `app('complete', app('chain', sym('link')))`; the slot member
  `slot(i)` → `app('slot', sym('i'))` (a literal slot index is `app('slot', int(i))`).
- **Arcs** `arc(a, b)` → `app('arc', sym('a'), sym('b'))`; `internal(e, arc)` →
  `app('internal', sym('e'), sym('arc'))`.
- **Two-role joint signer set** (the human-stall joint override's payer+payee signer) →
  `app('set', sym('payer'), sym('payee'))`, used as a licence `by` and as the role argument of `all(...)`.
  This is the least grounded convention here — `lift-rules.md` writes the joint signer only in prose — and
  should be sanity-checked against the fixtures ticket's rendering of the human-stall design.

---

## 8. The schema's authentic-layer check, and why sufficiency stays in the evaluator

The Quereus tally schema (`packages/taleus-core/schema/`) checks exactly one thing about a chit at
append time: is it **authentically** signed (§ *The authentic layer* below)? It never implements licence
matching, never evaluates a licence's `requires`, and never runs any other part of the rule-set language.
**Sufficiency** — does the chit's carried proof satisfy its licence's `requires`? — is the rule-set
**evaluator**'s job (`src/ruleset/evaluator.ts`): it runs in the writer's engine before the chit is
written, in each reader's engine as the chit arrives, and in any observer re-checking from the stored
rows (§ Validity in `lift-rules.md`). It is deliberately not a database function — the storage platform
carries nothing app-specific, so a strand's checks are only those its generic functions (`digest`,
`verify`) can express.

That split was not arbitrary: ticket `feat-tallynet-rule-set-proposal-acceptance` asked whether
sufficiency could be ported into a Quereus `CHECK` the same way the authentic layer is, and found real
limits. They are recorded below because they explain why sufficiency lives in the evaluator rather than
the schema, and because the **counting core** they did prove out is exactly what the legacy
voter-majority schema gate (below) already uses.

**What a schema-side sufficiency check would have had to cover.** Across the whole catalog
(`src/ruleset/catalog.ts`), licence `by`/`requires` expressions use only these operators:

`and or not > >= = + - position holds present double decided state all any count card ceil / exists
seat anchor by giver receiver partners give receive prev next slot arc set`

plus fact-kind symbols (`promise`, `vote.commit`, `release`, …) and the **opaque** `pivotal` (A3's
recovery-equivalent submajority) — opaque means the evaluator returns `none` for it and it never
authorises. Never `expects` (never validator-checked, § 3 Licence fields), clocks / time terms (validity
must be re-derivable forever from the record alone, so no licence `requires` in the catalog reads a clock
— deadlines live in `expects` and in deciders evaluated at lift time), or absence (no negation over
others' facts, "no X signed" is never a validity condition).

**Exact arithmetic must match bit-for-bit.** Need thresholds use exact rationals (`ceil(card(voter) / 2)`),
so any second implementation of this arithmetic would have to reproduce `src/ruleset/rational.ts`'s
semantics exactly (integer-pair rationals, exact `ceil`, division by zero is no-value) or fork validity
by rounding differently from the evaluator. The evaluator is the only implementation of it; there is no
schema-side arithmetic that needs to stay in step with it.

**What the Quereus feasibility spikes actually proved.** Ticket 9.15's spike proved a Quereus CHECK can
recompute a voter majority with `set_verify` once the digest is a plugin-framed digest + `set_commit`
(not DAG-CBOR); `draft1.qsql` used this to settle lifts on a recomputed voter majority (`json_each` +
`verify` + `set_verify`, ticket 9.1521) rather than a referee signature. So the **counting core**
(`all`/`any`/`count`/`card` over signer sets) has a proven SQL expression — but that recomputed majority
is the **legacy settlement model**: it hard-codes one rule set, where settlement now runs through the
rule-set-driven evaluator (fact-driven settlement node + CID-selected driver). Migrating the schema gate
off that legacy majority recompute, back onto authentic-only, is engine work, written up in
[docs/integration.md](integration.md) § What the engine must build.

**Why full sufficiency stayed out of the schema regardless of that counting-core result:**

- **`exists`** (bounded quantifier with a binding variable, A3's reverse licence) has no obvious SQL
  CHECK shape; correlated-subquery encodings exist but none is spiked. The evaluator implements it
  directly (`src/ruleset/evaluator.ts`).
- **`complete(chain)`** (A10) walks a linked structure to confirm a full chain — recursive in shape, and
  SQL CHECK constraints do not recurse. The evaluator implements it directly over the in-memory fact set,
  where recursion is ordinary code.

### The authentic layer: the signed-fact preimage

Everything above is the **sufficiency** check (do the facts satisfy the licence's `requires`?). It rests on
a prior, simpler check — the **authentic** layer (`lift-rules.md` § Validity): *is each fact actually signed
by the key it names, bound to this lift?* Sufficiency reasons over facts it trusts; authenticity is what makes
them trustworthy. Authenticity is schema-checkable with only the platform's generic `digest(...)` and
`verify(...)` — no rule-language evaluation — because every signed fact is made and checked over one of two
flat, framed preimages, and the schema can rebuild either from the chit row's columns.

The in-memory engine runs this exact check as `chitProofAuthentic` (`src/ruleset/chit-proof.ts`): for the
chit and each proof fact it picks the preimage by `consensusFace(kind)`, resolves the signer's key for the
fact's key class (the `resolveKey` seam — see `docs/integration.md` § What the engine must build), and
verifies the signature over the preimage, never throwing on a non-canonical base64url key or signature. The
schema transcribes the same preimage families (this section) and must reach the same yes/no; the two are the
authentic gate on either side of the database.

**Which preimage a fact uses is a pure function of its kind.** The mapping is `consensusFace(kind)`
(`src/consensus/types.ts`):

| fact kind | consensus face | preimage |
|---|---|---|
| `promise` | `P` | `recordDigest(P, record)` |
| `refuse` | `NP` | `recordDigest(NP, record)` |
| `vote.commit` | `C` | `recordDigest(C, record)` |
| `vote.void` | `NC` | `recordDigest(NC, record)` |
| every other kind (`release`, `reverse`, `reassert`, `abandon`, `convene`, `seal`, `link`, `secede`, `receipt`, `vouch`, …) | — (none) | `chitFactDigest(liftRef, fact)` |

A fact with a consensus face reuses `recordDigest` — the **12-field record preimage the lift's voters already
sign** (§ 7 Settled encodings; `src/consensus/digest.ts`), so a chit that cites "the payee double-signed the
vote" carries literally the payee's `C`/`NC` consensus signatures, byte-identical. The schema already
recomputes that preimage (`taleus-core`'s `lift/digest-parity.test.ts`), so the authentic check for these
kinds is the record digest it already has.

**Every other kind is signed over `chitFactDigest`** — a new sibling preimage, built exactly like
`recordDigest` (the same framed `digest()` from `@optimystic/quereus-plugin-crypto`, NOT DAG-CBOR), so a
Quereus CHECK rebuilds it from columns. The fields, in order:

```
[ CHIT_FACT_DOMAIN, transactionCode, sessionCode, ruleSet, valuesRoot(ruleSetValues),
  kind, keyClass, tally, slotField, extends, arcRoot, confirmsRoot ]
```

- `CHIT_FACT_DOMAIN` — the version/domain tag `'taleus/lift-chit-fact/v1'` (bump to re-key every chit-fact
  signature; the schema bumps the same literal).
- `transactionCode` + `sessionCode` — bind the fact to THIS lift (the replay / "proof from another lift"
  defence).
- `ruleSet` — the rule-set CID.
- `valuesRoot(ruleSetValues)` — the **same** salted set-commitment `recordDigest` binds (§ 7), reused
  verbatim, so the schema rebuilds it with the SQL it already has for the record.
- `kind` — the type-substitution defence (`release` relabelled `reverse` yields other bytes).
- `keyClass` — `'routine'` or `'high'` (= the fact's `key`), so a routine fact cannot be relabelled a high
  one a licence demands.
- `tally` — the `(e)` binding (`release(e)`, …); the empty string `''` for a lift-scoped fact
  (`convene`/`abandon`/`seal`).
- `slotField` — the `link(i)` slot. **This one field is INTEGER affinity** (a JS number → the framing's
  `TAG_INT`, exactly as `recordDigest` binds `thresholdNum`/`thresholdDen`); the "no slot" sentinel is `-1`.
- `extends` — the chained-fact predecessor `factId` (`link(i)` → `link(i-1)`); `''` when absent.
- `arcRoot` — the `secede(arc)` binding: an **order-preserving**, length-framed `digest` of the arc members
  (NOT a sorting `set_commit` like `votersRoot` — an arc is a route-ordered member list, so `[a,b,c]` and
  `[c,b,a]` must differ); `''` when the fact has no arc.
- `confirmsRoot` — for a `vouch` fact, a length-framed `digest` of the confirmed statement's
  `[signer, kind, key, tally, slotField, extends, arcRoot]` (each encoded as above), bound so a partner's
  confirmation cannot be re-pointed at another statement after signing; `''` on every other kind (which carry
  no `confirms`). The 12th and last field.

**Every field is TEXT affinity except `slotField`, which is INTEGER.** That one distinction is the whole
reason a chit-row CHECK is a faithful *transcription* of this list rather than a fresh design: the schema
binds `slotField` as an integer (sentinel `-1`) and everything else as text, and the bytes match. The signer
is NOT in the preimage (as in `recordDigest`): `verify()` uses the signer's key, and the model checks the
signing key against the claimed signer separately (the authentic read-out, the next ticket). The golden
vectors a consumer's DB-parity test rebuilds live in `src/consensus/chit-digest-fixtures.ts`, exported from
`tallynet/testing`; the transcription the consumer must copy is `docs/integration.md` § Chit proof encoding.
