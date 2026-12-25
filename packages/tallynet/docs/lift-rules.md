# Lift rule sets

> **Draft, under design** (`feat-tallynet-lift-rule-sets`). Sections marked **Open** are decisions not yet made.

A lift runs under a **rule set**: a small machine-readable document that says how each party's lift engine
conducts and judges the lift. The rule set's **CID is its name**. There is no registry and no official list: a
proposer picks a rule set and supplies values for its parameters; each node decides, from the CID and the values,
whether it can and will take part.

## Two documents, two jobs

| | Prose lift contract | Machine rule set |
|---|---|---|
| Binds | the **parties** (people) | each party's **lift engine** |
| Says | duties (honesty, competence, fidelity, good faith), remedies; that the parties adopt the rule set's outcomes | which signed facts exist, who may sign them and when, which one decides a tally's value, and the maximum times the parties sign up to |
| Enforced by | the parties' agreement, reputation, dispute process | each party's engine, which checks every chit it writes or reads; the tally schema checks only shape and that each conditional chit, lift chit and release is signed by an agent of its party |
| Format | Stroc document | DAG-CBOR document (below) |

- **The prose adopts the rule set.** A lift is carried out under the rule set named in the lift record, and the
  outcomes it produces bind the parties.
- **The engine is the party's agent.** A party is bound by what its software signs on its behalf.
- **The machine judges facts; the prose carries duties.** A node's engine is judged only by the signed facts it
  adds: cogent, consistent facts and the lift succeeds; nonsense or silence and the other parties act on that. A
  node need not even read the rule set if its software produces the right facts. The *parties*, though, owe
  duties — honesty, competence, fidelity, good faith — and those live in the prose: the tally contract for what
  partners owe each other, the lift contract for what every party owes the whole lift (promising a lift signs it).
- **The rule set is the yardstick.** Its declared limits make duties measurable: the prose can say a party
  performs by acting within the limits declared in the lift's rule set (e.g. answering a release request by its
  limit), which the record can show.
- **Duties to all, remedies through neighbours.** Each party owes the whole lift, but discharges that duty by
  performing with its two neighbours; performance hop by hop gives the group what it expects. When a party fails,
  the harm lands first on a neighbour (C3/C4), which holds the remedy under their tally contract. That neighbour in
  turn owes the group: it passes the evidence and consequences along, so repair runs back toward the offender
  (A21) instead of stopping at the first victim. Chits carrying their proof is what makes that possible.
- **In a dispute,** the signed record plus the rule set is the evidence; the prose decides the consequence.
- **Direction of reference.** Neither document can contain the other's hash. The rule set references the prose
  by CID (one prose contract can serve many rule sets); the lift record carries the rule set's CID; the prose
  refers generically to "the rule set named in the lift".

## The rule set document

A map with these keys (`?` = optional). Shown as YAML for reading; the bytes are DAG-CBOR.

| Key | Meaning |
|---|---|
| `language` | the rule-set language version, e.g. `"tallynet.rules/0"` |
| `requires` | building blocks a node must implement to take part (refuse if any is unknown) |
| `optional?` | building blocks a node may ignore if unknown |
| `facts` | the kinds of signed fact the lift uses (§ Vocabulary) |
| `deciders` | who decides the lift outcome, and by what counts |
| `licences` | who may sign each fact, under which key, and when (§ Licences) |
| `conflicts?` | pairs of facts no one may sign both of; a signer holding both is a proven double signer (§ Conflicts and alarms) |
| `rank` | ordered "if condition, then value" rules deciding a tally's value; the first match wins |
| `params` | declared parameters: name, type, scope, source, range, default |
| `constraints?` | conditions the parameter values must satisfy together |
| `limits` | declared maximum times (parameterized), so parties know up front what they sign up to |
| `ship?` | the condition a node waits for before acting on the outside world (shipping goods, freeing held credit); advice to engines and apps, never checked by validators |
| `prose` | CID of the Stroc lift contract |
| `checked?` | CIDs of formal specs/findings this rule set was checked against |
| `supersedes?` | CID of the rule set this one revises (lineage, not authority) |
| `label?` | a human hint; **not** a name, carries no authority |

### Encoding and CID

- DAG-CBOR, canonical form: map keys in canonical order, no floats, no `undefined`.
- Numbers are integers; fractions are `[num, den]` pairs in lowest terms; durations are integer milliseconds.
- CIDv1, codec `dag-cbor`, multihash `sha2-256`.
- A rule set never contains parameter **values**, only their declarations, so one CID serves every lift that
  uses it.
- **Language version.** There is one language, and it is a **draft** until its first stable release. While a
  draft, the `language` field reads `tallynet.rules/0` and every term, encoding rule and therefore every CID may
  change; nothing outside this repository may rely on a draft CID, and the catalog regenerates them. The first
  stable release is `tallynet.rules/1`, the first version consumer apps and nodes may depend on. Every later
  change that a node must understand is a new version, so a node can tell from the `language` field alone
  whether it can evaluate a rule set (and refuse one it cannot). Short-name prefixes follow the version
  (`tr0:` for the draft, `tr1:` after release).
- **Open:** whether to fix key spellings and order inside lists (e.g. `requires`), e.g. sorted, so two people who
  write the "same" rule set get the same CID.

## Facts form a set; values are a function of the set

The language is order-free, in the style of a CRDT:
- **Facts only accumulate.** A node merges whatever it receives by set union; arrival order is never recorded and
  no rule may depend on it.
- **Every value is a fixed function of the set held.** The `deciders` and `rank` rules are that function, and
  every conflict is resolved explicitly: "if A and B are both present, the result is C". A party's choice is
  itself a new signed fact added to the set.
- Any two nodes holding the same facts therefore compute the same values (convergence by construction).

**Finality.** A value can change when a new fact arrives, so a node must know when a value is **final**: when no
fact that outranks it can still legally be signed by anyone. Acting on a value (releasing held credit, shipping
goods) is safe only once it is final. Finality is derived from the rule set's own licences and rank, so the
language can report it. Anything ranked below a double-signature proof is never strictly final, because a double
signature can always still appear; that is A21's repairability, visible in the rules. Finality is read per
member: a value only the reader's own double signature could change is final for an honest reader. A rule set that wants an
outcome to stay put once the parties have agreed it tags that rank rule `agreed`; a later proof then raises an
alarm for people instead of changing the value (§ Conflicts and alarms).

**Absence is agreed, never tested.** With no master clock, nobody can prove that something failed to arrive in
time. A rule never acts on "X did not happen". Instead, the parties who would bear the consequence sign a positive
fact ("we agree time is up"), or a delegate they all accepted in advance signs it (a timekeeper referee; whether
an outside delegate can fit is open, since it shares no route tally). That
signed agreement is what rules act on, and it binds only those who signed it or delegated it. A fact signed by one
side alone cannot outrank a fact both sides agreed, so a unilateral timeout stays overridable.

## Vocabulary

### Roles

`payer`, `payee`, `participant`, `voter` (a member set named in the lift), `originator`, and per tally `e`:
`giver(e)`, `receiver(e)`, `partners(e)` (both of them), `position(e)` (counted from 0: the payee's own tally is
0, rising by one per tally toward the payer). `size(role)` is the number of members in a role, fixed when the lift
forms (e.g. `size(participant)`). The referee terms below (`referee`, `nominator`, `anchor`) are for study: whether
voters outside the route can take part is open, since a referee shares no tally on the route to record or read a
fact on.

- `self` — in a licence, the member signing the fact being checked.
- `nominator(x)` — for a referee `x`, the participant that proposed it; the lift record names it beside the
  referee, so every promise signs it.
- `slot(i)` — the member at position `i` of a signing order the rule set fixes (e.g. route order, payee first).

### Facts

Each fact kind is a building block. A fact is signed by one member over the lift's immutable core. A step that
needs several people is one fact per signer, counted: "both partners agreed" is `all(abandon(e), partners(e))`,
"a majority agreed" is `count(abandon, participant) >= abandonNeed`. There is no multi-signature fact shape.

| Fact | Phase | Notes |
|---|---|---|
| `promise`, `refuse` | lift | a participant joins or declines |
| `vote.commit`, `vote.void` | lift | a voter's decision |
| `seal` | lift | "I hold the full commit proof"; all participants' seals together are the lift's ship signal |
| `convene` | lift | a participant asks the others to settle a stuck lift by hand (the roll call) |
| `abandon` | lift | a participant votes to end the whole lift at the null outcome |
| `abandon(e)` | tally | one partner agrees to end just this tally at the null outcome |
| `release(e)` | tally | the tally moves no value (timeout) |
| `reverse(e)` | tally | a committed tally's value is undone (recovery) |
| `reassert(e)` | tally | a released/reversed tally moves value again |
| `confirm` | lift | the payer confirms its own give is good |
| `vouch` | lift | reserved: a tally partner confirms its neighbour's `high` fact (§ Licences); never named by a rule set |
| `receipt`, `expired` | lift | a timekeeper's dated statements |
| `release-request` | lift | the payer asks the route to release (signed once; `release(e)` licences may require it) |
| `timeout(e)` | tally | the giver times out a pending tally |
| `stall(e)`, `override(e)` | tally | partners freeze a stuck tally; people settle it by hand |
| `closed` | lift | a participant accepts a void as closed |
| `secede(arc)` | arc | a member of a stretch of the route agrees to leave a stuck lift |
| `link(i)` | lift | the slot-`i` signature in a sequential signing order |

A rule set lists each fact kind it uses in `facts`. An entry may be a map that adds one of two fields to the
fact:
- **`extends: <fact>`** — the fact carries the hash of the fact it extends, e.g. `link(i): { extends: link(i−1) }`.
  The facts still form a set; each points at its predecessor. `complete(chain(link))` holds when every slot is
  filled and each link extends the link actually present at the slot before it.
- **`names: member`** — the fact names a member, e.g. `secede(arc): { names: member }` for the party the signer
  believes is stuck. It proves nothing: no condition may read it; apps show it to people.

### Conditions

Used in `deciders`, `licences` and `rank`. Deliberately small and decidable. Every condition is about facts
**present** in a set; there is no negation over others' facts.

- `all(fact, role)`, `any(fact, role)`, `count(fact, role) >= expr` (a double signer counts on both sides)
- `present(fact)`, `holds(member, fact)` — what a member has in hand (never "exists somewhere")
- `double(role)` — a member of the role holds both facts of a conflicting pair (proof of equivocation);
  `double(role, phase)` narrows it to the two faces of one phase
- `decided(commit)`, `decided(void)` — the `deciders` condition for that outcome holds over the facts present
  (the full commit proof is `decided(commit)`)
- `state(e) = pending | committed | void` — the lift's decision as it applies to tally `e`: `committed` once
  `decided(commit)` holds and both partners of `e` promised, `void` once `decided(void)` holds, else `pending`.
  Tally facts (`release(e)`, `reverse(e)`, `reassert(e)`, …) never change it; a rule tests them with
  `present(…)`, and the `rank` decides what they mean, so one partner's fact cannot override a rule that needs
  both
- `exists x in set:` — bounded quantifier over a member set
- `and`, `or`

### Licences

A licence says who may sign a fact, with which key, and when:

| Field | Meaning |
|---|---|
| `by` | the role that may sign: one signature per member of it (`payee`, `participant`, `receiver(e)`, `partners(e)`, …) |
| `key?` | `routine` (default: the acting machine's per-lift key) or `high` (a person key the party registered on the tally, kept apart from its machines) |
| `human?` | `true` if the step is a person's choice: the engine never signs it on its own; an app offers it to the person |
| `requires?` | checked by every validator (the writer's engine, every reader's engine, any observer): signed facts present in the set |
| `expects?` | checked only by the signer before it signs, on its own knowledge: its clock (`after(t)`, `before(t)`), the absence of something, its own risk. Validators never evaluate these; with no master clock they couldn't |

- **Checking a high key.** A validator can only check a signature against a key it has, and only a member's
  tally partner holds the person keys registered on their tally. So a `high` fact is checked by the signer's
  tally partner on the route, which relays a signed `vouch` naming the member, the fact and the tally; every
  other node counts the fact iff such a `vouch` is present. A member may hold several registered keys. A false
  `vouch` is attributable to the partner that signed it, and a partner can only vouch for facts of its own
  neighbour. As an accepted property, a partner's `vouch` alone makes its neighbour's person step count — a
  colluding partner can complete its neighbour's `abandon(e)` without any stolen key (the neighbour's only
  signal is the `confirmation-unbacked` trace on its own node), and a partner can block every person step of a
  member whose only route tally is with it, by never vouching. Both stay confined to the partner's own
  neighbour (`design.md` principle 5).
- **`key` and `human` are separate.** A step can be a person's choice under the routine key (a two-party
  agreement on a small tally), and a high key can guard a step software takes on the person's prior instruction.

### Conflicts and alarms

- **Declared pairs.** `conflicts` lists pairs of facts that contradict each other, e.g. `[seal, abandon]`: "I hold
  the full commit proof" against "end this lift". The two faces of a vote (`vote.commit`, `vote.void`) are always a
  pair. An engine never signs a fact that conflicts with one it has signed; a member holding both is a proven
  double signer, and `double(role)` counts it.
- **No first-come rule.** Two nodes can receive the same two facts in opposite orders, so "the first one stands"
  would leave them disagreeing for good. When both facts of a contradiction are present, the `rank` order picks
  the value, the same for everyone.
- **`agreed` outcomes stay put.** A rank rule tagged `agreed` marks an outcome the parties signed to together (a
  full set of seals, a decided `abandon`, both halves of an `abandon(e)`). No rank rule whose condition rests on
  a double signature (a `reverse`, a `double(…)`) may stand above an `agreed` rule. A proof that arrives after an
  agreed outcome changes nothing automatically; it raises an alarm.
- **Alarm.** Whenever the fact set holds a contradiction (a double signer, or two `agreed` outcomes both present),
  the evaluator reports an **alarm** alongside the value, naming the signers. The alarm moves no value; it is
  what an app shows a person (escalation), and the signed facts are the evidence for the tally contract's
  remedy.

### Time and parameter expressions

Integer arithmetic over parameters and roles: `+`, `−`, `×` by an integer, comparisons. Example:
`expiry + grace + step × position(e)`.

### Route terms

`position(e)` (0 for the payee's own tally, +1 per tally toward the payer), `routeLength`. Everyone can compute
these from the record; nobody can know how far they are from a break, so rules use position, e.g. "a timeout of
`T × position(e)`".

- `seat(m)` — a member's hops from the payee: `seat(payee) = 0`, `seat(giver(e)) = position(e) + 1`. Referees
  have no seat.
- `anchor(x)` — where a double voter's harm is bounded: `seat(x)` for a participant, `seat(nominator(x))` for a
  referee.
- `give(m)`, `receive(m)` — the tally where member `m` gives or receives value (the payer has no receive, the
  payee no give).
- `prev(e)`, `next(e)` — the tally one step toward the payer, and one step toward the payee. Used inside other
  terms, e.g. `present(release(prev(e)))` or `state(prev(e)) = committed`.
- `arc(a, b)` — the members from `a` to `b` along the route, both included; `a` is the member nearer the payee.
  An arc is contiguous by construction and must not be the whole route. `internal(e, arc)` — both partners of
  `e` are in the arc. `all(secede(arc), arc)` — every member of the arc signed.

A condition on a term that does not exist (the payer's `receive`, `prev` of the payer's own tally) is false.

### Lift references

A lift that heals another (completing a stuck lift by a separate payment) names it in its own record:
`heals: { lift: <lift id>, winner: member, loser: member }`, signed with the rest of the record by every promise.
A rule set governs one lift, so the reference is read only by the healing lift's own rules and by people; the
healed lift's facts do not change.

## Validity: how a chit is proved

A tally-level chit (release, reverse, reassert) carries its **proof**: the signed facts that satisfied its
licence. The lift record carries the rule set CID. The proof is stored with the chit, so anyone holding the tally
can evaluate it again. The proof is the recorder's **validity claim**. Validity is checked in two layers, both by
the engines — the writer's before it writes, the partner's as the chit arrives, any observer's from the stored
rows — never by the tally schema, which checks only the shape of what is recorded and that its signer is an agent
of its party:

- **Authentic.** Each fact in the proof is signed by the key it names, and the proof is bound to this lift, its
  rule set CID and this chit. Facts are signed over one of two preimages: the consensus faces (`P`/`NP`/`C`/`NC`)
  over the record digest, every other fact over the chit-fact digest (`docs/integration.md` § 5).
- **Sufficient — the evaluator.** Does the proof satisfy the licence's `requires`, under the rule set and the
  tally? One **general evaluator** for the rule language answers this; no rule set is hard-coded anywhere.

A partner that finds a claim false raises an alarm with the signed evidence; the false claim is attributable to
its recorder.

- Software must be as capable as the *language*, not as every rule set. A new language version means a software
  upgrade, and the `requires` check tells a node when it needs one.
- The language stays small and always decidable, so every engine and observer reaches the same verdict from the
  same rows.
- An honest engine never writes a chit its proof does not support. A chit that fails the evaluator is an
  **alarm**: it is signed by its writer and stored with its proof, so it is detectable and attributable, and the
  harm stays with the writer's tally partner, who holds the remedy under the tally contract. Nothing flips a value
  automatically.
- The evaluator is not a database function: the storage platform carries nothing app-specific, so a strand's
  checks are only those the platform's generic functions can express.

## Limits and assumptions

The rule set declares **limits**: parameterized maximum times, e.g. how long a receiver may take to answer a
release request at its position. Parties sign up to them knowingly.

Behaviour the guarantees depend on (the payee decides by the expiry, partners answer within their limits, facts
are forwarded) is a duty of the parties, stated in the prose, not an order to software. It appears as **assumptions** in reviews: "no honest party ends
short, provided neighbours answer within their declared limits and a fact recorded on a tally reaches the partner within `deliveryBound`".
When a partner violates an assumption, its neighbour is the one harmed and the one with a remedy.

## Parameters

A rule set declares each parameter; the **values** come from outside the hash.

```yaml
params:
  expiry: { type: duration, scope: lift, from: originator, range: [60000, 604800000] }
  step:   { type: duration, scope: lift, from: originator, range: [1000, 86400000] }
  grace:  { type: duration, scope: node, from: each,       range: [0, 60000], default: 5000 }
```

- **Types:** `int`, `ratio`, `duration`, `member-set`, `bool`, and enumerations of building blocks only where they
  do not change the safety class.
- **Scope:** `lift` (one value for the lift), `hop` (one per tally, e.g. a per-position deadline), `node` (each
  member chooses its own value within the declared maximum; not signed into the record).
- **Source:** `originator` proposes; `each` member supplies its own.
- **Ranges** bound what a proposer may choose. A node may accept a narrower range for itself.
- Values with scope `lift` or `hop` ride the promise-signed record core with the rule set CID, so every signature
  binds them.

**What may not be a parameter:** anything that changes the safety class — who decides, what outranks what, what
counts as proof. Those are inside the hash. A parameter like "commit wins or void wins" would let one CID cover
designs with different safety, and a review of that CID would mean little.

### Constraints

Safety depends on relations between values, not only on ranges. The rule set states them; a node checks proposed
values against them before promising.

```yaml
constraints:
  - step > deliveryBound          # else an honest party can end short (formal: Step >= Delay + 1)
  - grace < expiry
```

Constraints may use route terms (`position(e)`, `routeLength`) and role sizes (`size(participant)`), which are
known once the route is found and before anyone promises. The model found the needed spacing grows when the
outcome must detour around a dark relay (`Step >= (3·Delay + 1)/2` in one shape). The model should restate that
finding in route terms, so a rule set can state it as a constraint.

## How a node decides to take part

1. Look up the rule set CID. Unknown → fetch the document, check its CID, then apply policy (below).
2. Check every `requires` block is implemented; ignore unknown `optional` ones.
3. Check the prose CID is acceptable.
4. Check each proposed value is in range, within the node's own limits, and that all constraints hold.
5. Decide whether it can live within the declared limits for this lift (e.g. keep a machine of its cadre reachable until its deadline).
6. Promise, or refuse.

**Policy for unknown rule sets.** A node keeps the CIDs it accepts, optionally with narrower ranges. By default it
accepts rule sets reviewed by reviewers it trusts; anything else needs an explicit opt-in (experimenters).

## Reviews

A review is a signed statement about a rule set CID, published by anyone:

```yaml
reviews: <rule set CID>
ranges: { step: [1000, 60000], deliveryBound: [..] }   # the values the review covers
checked: [<spec CID>, <findings CID>]                  # what was run
verdict: { safe: bounded, live: conditional, harm: ... }
by: <reviewer key>
```

A node follows reviewers it chooses, as the app already does with Stroc publishers. No reviewer is official.

## Examples

### ChipNet's rule (today's TallyNet refusal behaviour)

```yaml
language: tallynet.rules/0
label: chipnet-settlement
requires: [vote.count, refusal.voids]
facts: [promise, refuse, vote.commit, vote.void]
deciders:
  void:   or(any(refuse, participant), count(vote.void, voter) >= ceil(|voter| / 2))
  commit: and(all(promise, participant), count(vote.commit, voter) >= ceil(|voter| / 2))
  order: [void, commit]          # void outranks commit when both are supported
rank: [lift-outcome]             # every tally takes the lift outcome
params:
  voter:     { type: member-set, scope: lift, from: originator }
  expiry:    { type: duration, scope: lift, from: originator }
prose: <CID>
```

This is the order-free form; ChipNet's code also keeps the first outcome it settles, which the language cannot
express (Appendix A9). The formal model's findings attach to this as reviews: a split with one double-promising participant; with an
even voter count, honest voters can split (`findings/summary.md` § ChipNet).

### The leading candidate: payee decides, release as written, recovery

```yaml
language: tallynet.rules/0
label: local-release
requires: [payee-decides, release.seek-then-sign, recovery.double-sign, chit.carries-proof]
facts: [promise, refuse, vote.commit, vote.void, release, reverse]
deciders:
  commit: and(all(promise, participant), any(vote.commit, payee))
  void:   any(vote.void, payee)
licences:
  release(e):
    by: receiver(e)
    requires: position(e) > 0                     # the payee's own tally settles only by its vote
    expects: and(not my give committed,           # answer with the commit instead
                 or(my give released or void, after(expiry + grace + step × position(e))))
  reverse(e):
    by: giver(e)
    requires: holds(giver(e), double(payee, vote))
rank:                                   # first matching rule decides the tally's value
  - if: present(reverse(e)),  then: none
  - if: present(release(e)),  then: none            # release outranks a late commit (fixed order)
  - if: state(e) = committed, then: value
  - else: none
params:
  expiry:        { type: duration, scope: lift, from: originator }
  step:          { type: duration, scope: lift, from: originator }
  deliveryBound: { type: duration, scope: lift, from: originator }
  grace:         { type: duration, scope: node, from: each, default: 5000 }
constraints:
  - step > deliveryBound
limits:
  answer(e): expiry + grace + step × position(e)   # by then a receiver answers a release request
prose: <CID>
checked: [<formal findings CID>]
```

Findings: no honest party short under the assumptions (the payee decides by the expiry, partners answer
within their limits, facts are forwarded, a recorded fact reaches the partner within `deliveryBound`). A commit that reaches a relay
after that relay's own release deadline leaves it short permanently (release outranks commit). This needs both
"not my give committed" and the chit carrying its proof; without them the loss has a second, spurious path.
Barring the payee from releasing its own tally closes the payee's race against itself, which the repairable
ranking otherwise allows. See `findings/local-lift.md` § 13.48972 and `findings/leading-mix.md` § Audit
re-check (13.6335).

### Payee decides, sealed, with the escalation ladder

```yaml
language: tallynet.rules/0
label: seal-ladder
requires: [payee-decides, seal, ladder]
facts: [promise, refuse, vote.commit, vote.void, seal, convene, abandon, abandon(e)]
deciders:
  commit: and(all(promise, participant), any(vote.commit, payee))
  void:   any(vote.void, payee)
  order:  [commit, void]                 # a payee that signs both: the commit stands; the alarm names the payee
licences:
  seal:
    by: participant
    requires: decided(commit)            # "I hold the full commit proof"
  convene:                               # the roll call: any one participant, alone
    by: participant
    key: high
    human: true
    requires: all(promise, participant)
    expects: not all(seal, participant)  # nothing to settle once sealed
  abandon:                               # end the whole lift at the null outcome
    by: participant
    key: high
    human: true
    requires: present(convene)
  abandon(e):                            # end one tally, both partners agreeing
    by: partners(e)
    key: high
    human: true
    requires: present(convene)
conflicts:
  - [seal, abandon]
  - [seal, abandon(e)]
rank:
  - if: and(all(seal, participant), state(e) = committed), then: value, agreed: true
  - if: count(abandon, participant) >= abandonNeed,        then: none,  agreed: true
  - if: all(abandon(e), partners(e)),                      then: none,  agreed: true
  - if: state(e) = committed,                              then: value   # provisional until sealed
  - else: none
params:
  abandonNeed: { type: int, scope: lift, from: originator }
constraints:
  - 2 × abandonNeed > size(participant)  # a strict majority: one stolen key never decides
  - abandonNeed <= size(participant)
limits: {}                               # no clock: the human steps wait for people
ship: all(seal, participant)
prose: <CID>
checked: [<formal findings CID>]
```

The payee ships on holding every participant's seal (`ship`, advice, not a rank rule). Nothing below the
seals is final, so nobody should act on a provisional value. A full set of seals and a decided `abandon` can
both be present only if more than half the participants signed both facts of a pair. The seals then stand,
because every participant signed one and the payee may already have shipped, and the alarm names the double
signers. The design has no `reverse`: a payee that signs both votes leaves the lift committed (everyone sealed
it) and raises an alarm instead of starting a reversal.

Findings: no honest party short at any rest unless it signed an `abandon(e)` (the two partners of an abandoned
tally end ±1, both signers); one stolen high key casts one vote and decides nothing; a routine-key cheat can
only stay silent; one unit per unsealed tally stays locked until people act. See
`formal/findings/escalation-ladder.md` (where `convene`, `abandon`, `abandon(e)` and `abandonNeed` are named
`repair`, `vote-void`, `bilateral-void` and `VoidNeedL`) and `formal/findings/seal-phase.md`. The carriers
there were searched with a payee that votes once; the agreed-seal ranking against a payee that signs both
votes (the model's `SealBeatsProof`) was witnessed at 3 parties only.

## Guarantees proved once for the language

- **Convergence.** Values are a function of the fact set and the rank always picks one winner, so every node that
  holds the same facts computes the same values. This holds by construction; the general model should confirm
  it once. Each rule set's review then concentrates on harm and on when values become final.
- **Finality is computable.** From the licences and rank, an evaluator can tell whether any outranking fact can
  still be signed.
- **Decidability.** Every condition and constraint is checkable in bounded time, by any engine or observer from
  the stored facts.

## Open

- Whether the vocabulary is a fixed set of building blocks (as above) or a small predicate language in the style
  of Miniscript / Crypto-Conditions. The draft is the former with a predicate flavour; the expressiveness test
  decides.
- Choices between rule sets are not decided once: each answer is its own rule set, and the formal model
  measures them side by side (`formal/findings/summary.md` § Where we stand). Still being measured:
  - what a late commit costs: a final release (the relay short), a repairable one (an overlift; the payee barred
    from releasing its own tally), a partition unwind (a reversal wave toward the payee, shipping on the payer's
    confirmation), or a human stall (an override signed with a higher-security key). All four are now measured
    (`formal/findings/summary.md` § Where we stand). The guarded `rank` form expresses all of them, the last two
    with per-signer counted facts and key classes (§ Licences).
  - which outcomes a rule set tags `agreed` (§ Conflicts and alarms). Leaving a proof on top keeps "nothing
    below a double-signature proof is strictly final" and lets recovery reverse value automatically; tagging the
    agreed outcome stops automatic reversal and leaves the proven double signer to the alarm and the tally
    contract. For `closed`, the agreed tag can leave honest parties split for good (measured), which is one
    reason it is ruled out.
- Whether `ConsensusMethod` retires. The rule set CID and values (`ruleSet`, `ruleSetValues`) replaced `liftContract`
  on the record and `UniQuery`; `ConsensusMethod` still rides both, for the legacy voter-majority settlement.

## Appendix: the analysed designs in the draft language

The expressiveness test: every settlement design the formal model studied
([`formal/findings/summary.md`](../formal/findings/summary.md)), written as a rule set. Only the parts that differ
from earlier entries are shown. Terms marked **(new)** were missing when the entry was written and are now in the vocabulary; they are listed with the
other gaps at the end.

### A1. Corrected majority (a refusal is grounds to vote void; settle on a count)

```yaml
deciders:
  commit: and(all(promise, participant), count(vote.commit, voter) >= commitNeed)
  void:   count(vote.void, voter) >= voidNeed
params:
  commitNeed:   { type: int, scope: lift, from: originator }
  voidNeed:     { type: int, scope: lift, from: originator }
  equivocators: { type: int, default: 0 }
constraints:
  - equivocators >= 0
  - commitNeed + voidNeed > |voter| + equivocators       # no view holds both outcomes
  - commitNeed + voidNeed <= |voter| + equivocators + 1  # a full honest turnout always decides
```

- A two-way voter counts on both sides, so counts only grow; the constraint keeps both outcomes from deciding
  unless more than `equivocators` voters signed both ways (rule-language rule 21).
- The order-free form: the outcome is whatever the facts held decide, with no "first to settle stands". Two nodes
  holding different facts can disagree for a while (a liar's split); once they hold the same facts they agree.
  The harm the model found comes from acting before the value is final.

### A2. Commit wins, and its mirror void wins

```yaml
deciders: { commit: …as A1…, void: …as A1…, order: [commit, void] }   # commit outranks void
# void wins:                                      order: [void, commit]
```

Expressible directly: the order says which outcome wins when both are supported. Under commit wins a void is
never final while a commit proof can still form; a commit is final once formed.

### A3. Recovery (commit wins, plus reversal back to the payee-most double voter)

```yaml
facts: […, reverse]
licences:
  reverse(e):
    by: giver(e)
    requires: exists x in voter: and(holds(giver(e), double(x, vote)), seat(giver(e)) > anchor(x))
rank:
  - if: present(reverse(e)),  then: none
  - if: state(e) = committed, then: value
  - else: none
params:
  proof: { type: enum[equiv-any, equiv-submajority, void-set], scope: lift }   # see gap 5
```

- `seat(member)` **(new)**: a member's hops from the payee, so "payer side of `x`" is
  `seat(giver(e)) > seat(x)`.
- `anchor(x)` **(new)**: `seat(x)` for a participant, `seat(nominator(x))` for a referee. Needs
  `nominator(member)` **(new)**, the member who proposed a referee.
- "The payee-most offender sets the boundary" follows, because any one double voter licenses the reversals on
  its payer side.

### A4. Payee decides

```yaml
deciders:
  commit: and(all(promise, participant), any(vote.commit, payee))
  void:   any(vote.void, payee)
```

Expressible as is. "No clock voids the lift" means no rule mentions `after(expiry)`.

### A5. Payee decides + timekeeper referee

```yaml
facts: […, receipt, expired, reverse]
licences:
  receipt: { by: referee, requires: holds(referee, vote.commit by payee), expects: before(expiry) }
  expired: { by: referee, expects: and(after(expiry), no receipt signed) }
  reverse(e): { by: giver(e), requires: holds(giver(e), expired) }
rank:
  - if: double(referee, timekeeping), then: …recovery against the nominator…   # receipt AND expired = proof
  - if: present(expired),             then: none for every tally (the unwind)
  - if: present(receipt),             then: value
  - …
```

- "Expired" is the agreed timeout, by a delegate everyone accepted when they promised. "No receipt signed" is the
  referee's own check (`expects`); signing both is a provable double signature that ranks above both.
- In this form an unwind no longer depends on *not having seen* a receipt, so the frozen-wave theft (a late
  receipt stranding a half-run unwind) should not arise. Unconfirmed: the general model must check it, along with
  what the double-signature rank does to the referee's nominator.

### A6. Silence (the giver times out a pending chit; a late commit re-asserts it)

```yaml
facts: […, timeout, reassert]
licences:
  timeout(e):  { by: giver(e), expects: and(after(expiry + grace), my tally still pending) }
  reassert(e): { by: partners(e), requires: and(present(timeout(e)), holds(self, decided(commit))) }
rank:
  - if: present(reassert(e)), then: value     # commit outranks timeout
  - if: present(timeout(e)),  then: none
  - if: state(e) = committed, then: value
  - else: none
```

- Expressible: `by: partners(e)` lets either partner sign, and `self` is the signer. The timeout is signed by the giver alone,
  so it ranks below the agreed commit: a unilateral timeout stays overridable, as the language requires.
- The per-party **cap** on still-returnable reversed chits counts across tallies and lifts. It can't live in one
  lift's rule set. Gap 3.

### A7. Local lift L0, L1, L2a, L2b

```yaml
# L0: two-party release, release outranks commit
licences:
  release(e): { by: receiver(e), expects: after(expiry + grace) }   # the receiver agrees time is up
rank: [ {if: present(release(e)), then: none}, {if: state(e) = committed, then: value}, {else: none} ]

# L0 with SeekFirst: add to release(e).expects:  my own give is released or committed

# L1: carried release, the giver releases alone once its own receive is released
  release(e) also: { by: giver(e), requires: holds(giver(e), release(receive(giver(e)))) }

# L2a: the payer's confirmation, then re-assertion
facts: […, confirm, reassert]
  confirm:     { by: payer, requires: state(give(payer)) = committed, expects: no release on my give }
  reassert(e): { by: receiver(e), requires: and(holds(receiver(e), confirm), state(e) = committed,
                                                present(release(e))) }
rank: [ {if: present(reassert(e)), then: value}, {if: present(release(e)), then: none}, … ]

# L2b: confirm is information only; no reassert licence, L0/L1 rank unchanged.
```

- Expressible, given `give(member)` and `receive(member)` **(new)**: the tally where a member gives or receives.
  The leading example above already uses `give`.
- L2a's "confirmation › release › unconfirmed commit" is just the order of the guarded rank rules: either order
  is expressible, as intended.

### A8. Release as written (seek first, sign at a per-position deadline)

This is the leading example in § Examples, with `limits` measured by `position(e)`.

### A9. ChipNet

**Not expressible as written**, by design: "first outcome to settle stands" and "keep the first face seen" both
depend on arrival order, which the language excludes. The example in § Examples is its order-free cousin (any
refusal voids, counted over the facts held). The order-dependence is exactly what the model found splits it.

### A10. Untested ideas (written before modelling)

These three ideas were written before modelling, to show what the vocabulary lacks. They have since been
modelled (`findings/untested-ideas.md`); each ends with what the model found.

**Sequential signing around the circle.** Each participant signs over the signatures before it, so its vote has
one slot. Every participant must sign.

```yaml
facts: […, link]                      # link(i): member at slot i signs over link(i−1)
licences:
  link(i): { by: slot(i), requires: present(link(i−1)), expects: I extend only one chain }
deciders:
  commit: chain(link) complete        # every slot filled, each extending the previous
rank:
  - if: double(slot(i), link), then: …recovery against that signer…
  - …
```

- Needs **chained facts** **(new)**: a fact that names the fact it extends (by hash), and `chain(…) complete`.
  Order-free still holds: the chain is a set of facts, each pointing at its predecessor.
- Two links at one slot are a double signature, so one honest signer who extends only one chain blocks two
  complete chains.
- The last signer can withhold; that is absence, handled only by an agreed timeout.
- *Modelled:* true of every slot with an honest successor (complete at 3), **false of the last slot**: it has no
  successor to filter it, so it alone can complete two conflicting chains as well as withhold. Any two distinct
  links at one slot fork; there is no harmless re-sign. With no timeout any silent slot stalls the lift forever.
  Adding the timekeeper's deadline void (A5) bounds the wait but needs a rank between that void and a later
  complete chain: void first splits honest parties for good; chain first lets the withholder time a flip. A
  payment lift closes its loop by delivering the chain back to the payer, which is behaviour (gap 4).

**An optional "closed" step.** After a void, each participant may sign "I accept this as closed". A full set makes
the void final, even under commit-wins.

```yaml
facts: […, closed]
licences:
  closed: { by: participant, requires: lift outcome = void }
rank:
  - if: all(closed, participant), then: void       # outranks a later commit proof
  - …commit wins below…
```

- Expressible with existing terms: it is **finality by agreement**, the multi-party form of the two-partner
  timeout.
- Open design question: does an agreed closure outrank a later double-signature proof, or stay below it?
- *Modelled:* the licence is two-sided — the signer must see a void, **and** validators must find the void's
  deciding facts present, or one byzantine `closed` could manufacture finality. Because the step is optional, any
  one participant keeps the void provisional forever by not signing, and closure needs everyone online. Until the
  set is full a signer is still flippable. A full set is final against an ordinary commit proof under either
  answer to the open question; against a double-signature proof only if closure outranks it, and then a party
  flipped before the set filled can stay split from one that saw it filled.

**Secession of an innocent arc.** The members of a contiguous stretch of the route, including its two end nodes,
unanimously agree to leave a stuck lift. Their internal tallies then move no value.

```yaml
facts: […, secede]
licences:
  secede(arc): { by: every member of arc, expects: the lift is stuck past my limit }
rank:
  - if: and(all(secede(arc), arc), internal(e, arc)), then: none
  - …
```

- Needs **arcs** **(new)**: `arc(a, b)` (the members from `a` to `b` along the route) and `internal(e, arc)`.
- It generalises the two-partner timeout from a pair to a contiguous group. The agreement binds only the arc.
- The alternative remedy, completing via a separate healing lift, links two lifts. A rule set governs one lift,
  so this needs a **cross-lift reference** **(new)**: a lift that names the lift it heals.
- If the original lift later commits, the arc's two end nodes hold equal and opposite imbalances. The model
  should confirm that nobody else is affected.
- *Modelled* (N=5, bounded): confirmed — only the stuck party's two direct partners carry the boundary movement;
  the supersession, signed by both partners of each internal tally, is final. Any one arc member can block the
  secession, but a failed one leaves the arc no worse off. A commit arriving mid-round strands the secession
  safely. "Stuck past my limit" is each signer's own clock, so nothing stops seceding from a lift that is merely
  slow. Not exercised: a double signer (the open question above) and the healing lift's own failures.

## Gaps found by the appendix

1. **Rules that depend on arrival order** ("first to settle stands", "first face seen") are excluded by design
   (§ Facts form a set). ChipNet's rule is written in its order-free form only.
2. **Absence.** Replaced by agreed timeouts and `expects` conditions (§ Facts form a set). No validator tests the
   absence of a fact.
3. **State outside the lift.** Credit capacity, overlift and the silence cap count across tallies and lifts.
   They belong to the tally (trading variables, credit limit) and node policy, not to a lift rule set. A rule
   set can only *declare* that it relies on one: `requires: [capacity.cap]`.
4. **Carrying is behaviour.** Which tallies a party records a fact on decides who *learns* an outcome, not which
   facts are valid, so it falls outside the language.
5. **Proof-strength variants** (`equiv-any`, `equiv-submajority`, `void-set`) change the safety class
   (submajority can strand a half-run unwind). By the rule in § Parameters they belong inside the hash as
   distinct conditions, not an enum parameter. A3 should be split into three rule sets.
6. **New terms needed, now in the vocabulary.** The formal studies (A3, A6, A7, A10, and
   `formal/findings/partition-unwind.md`, `human-stall.md`, `untested-ideas.md`, `seal-phase.md`,
   `escalation-ladder.md`) needed terms the first draft lacked. All are now in § Vocabulary:
   - route and membership: `seat`, `anchor`, `nominator`, `give`, `receive`, `prev`, `next`, `self`, `slot(i)`,
     arcs (`arc(a, b)`, `internal(e, arc)`) (§ Roles, § Route terms); `either(e)` is `by: partners(e)`;
   - facts: `seal`, `convene`, `abandon`, `abandon(e)`, `release-request`, `timeout(e)`, `stall(e)`,
     `override(e)`, `closed`, `secede(arc)`, `link(i)`; chained facts (`extends`, `complete(chain(…))`) and the
     information-only `names` field (§ Facts); per-signer counted facts in place of multi-signed ones (a
     two-signed `reverse` or `stall`, a joint `override`, the ladder's halves);
   - counting: `size(role)` for a fixed strict majority; `decided(outcome)` for the full commit proof
     (§ Conditions);
   - licences: key classes, partner-vouched `high` facts, the human-action marker (§ Licences);
   - ranking: declared conflicting pairs, the shared `agreed` tag and the alarm (§ Conflicts and alarms);
   - the `ship` condition (§ The rule set document) and the healing lift's `heals` reference (§ Lift
     references; its effect was not modelled).
   None depends on order. The roll call's answer window is app and prose, not a rule (absence is never tested),
   which is why the ladder decides on a fixed count.
   - confirmed **not expressible**: an evidence-backed "deadbeat" check (it needs the stuck party's own
     signature, which by definition never comes), and a quorum whose meaning depends on which facts existed
     when each half was signed (an any-one override's winner, a stalled-partners quorum at 4+ parties). Both
     depend on order, which § Facts form a set excludes.

**Verdict.** Every analysed design can be written with the additions in gap 6, ChipNet only in its order-free
form. With arrival order excluded and absence replaced by agreed timeouts, every expressible rule set converges by
construction; what a review must then establish is harm, and when values become final.
