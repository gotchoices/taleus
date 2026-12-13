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
| Enforced by | the parties' agreement, reputation, dispute process | the engine, and the tally schema's checks |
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
| `licences` | who may sign each tally-level fact, and when |
| `rank` | ordered "if condition, then value" rules deciding a tally's value; the first match wins |
| `params` | declared parameters: name, type, scope, source, range, default |
| `constraints?` | conditions the parameter values must satisfy together |
| `limits` | declared maximum times (parameterized), so parties know up front what they sign up to |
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
signature can always still appear; that is A21's repairability, visible in the rules.

**Absence is agreed, never tested.** With no master clock, nobody can prove that something failed to arrive in
time. A rule never acts on "X did not happen". Instead, the parties who would bear the consequence sign a positive
fact ("we agree time is up"), or a delegate they all accepted in advance signs it (a timekeeper referee). That
signed agreement is what rules act on, and it binds only those who signed it or delegated it. A fact signed by one
side alone cannot outrank a fact both sides agreed, so a unilateral timeout stays overridable.

## Vocabulary

### Roles

`payer`, `payee`, `participant`, `voter` (a member set named in the lift), `originator`, and per tally `e`:
`giver(e)`, `receiver(e)`, `position(e)` (counted from 0: the payee's own tally is 0, rising by one per tally
toward the payer).

### Facts

Each fact kind is a building block. A fact is signed by one member over the lift's immutable core.

| Fact | Phase | Notes |
|---|---|---|
| `promise`, `refuse` | lift | a participant joins or declines |
| `vote.commit`, `vote.void` | lift | a voter's decision |
| `release(e)` | tally | the tally moves no value (timeout) |
| `reverse(e)` | tally | a committed tally's value is undone (recovery) |
| `reassert(e)` | tally | a released/reversed tally moves value again |
| `confirm` | lift | the payer confirms its own give is good |
| `receipt`, `expired` | lift | a timekeeper's dated statements |

### Conditions

Used in `deciders`, `licences` and `rank`. Deliberately small and decidable. Every condition is about facts
**present** in a set; there is no negation over others' facts.

- `all(fact, role)`, `any(fact, role)`, `count(fact, role) >= expr`, `countx(…)` (excluding double signers)
- `present(fact)`, `holds(member, fact)` — what a member has in hand (never "exists somewhere")
- `double(role, phase)` — a signer has signed both faces of a phase (proof of equivocation)
- `state(e) = pending | committed | released | reversed | void` — itself derived from the facts present
- `exists x in set:` — bounded quantifier over a member set
- `and`, `or`

A licence has two kinds of condition:
- **`requires`** — checked by every validator, including the tally schema: signed facts present in the set.
- **`expects`** — checked only by the signer before it signs, on its own knowledge: its clock (`after(t)`,
  `before(t)`), the absence of something, its own risk. Validators never evaluate these; with no master clock
  they couldn't.

### Time and parameter expressions

Integer arithmetic over parameters and roles: `+`, `−`, `×` by an integer, comparisons. Example:
`expiry + grace + step × position(e)`.

### Route terms

`position(e)` (0 for the payee's own tally, +1 per tally toward the payer), `routeLength`. Everyone can compute these from the record; nobody can know
how far they are from a break, so rules use position, e.g. "a timeout of `T × position(e)`".

## Validity: how a chit is proved

A tally-level chit (release, reverse, reassert) carries its **proof**: the signed facts that satisfied its
licence. The lift record carries the rule set CID. The tally schema does not hard-code any rule set; it runs **one
general evaluator** for the rule language: given the rule set, the proof and the tally, does the licence
condition hold?

- Software must be as capable as the *language*, not as every rule set. A new language version means a software
  upgrade, and the `requires` check tells a node when it needs one.
- This is why the language must stay small and always decidable: its evaluator lives inside the tally schema (as
  `verify()` does today).
- A partner cannot append a chit the evaluator rejects, so carrying the proof is enforced, not just expected.

## Limits and assumptions

The rule set declares **limits**: parameterized maximum times, e.g. how long a receiver may take to answer a
release request at its position. Parties sign up to them knowingly.

Behaviour the guarantees depend on (the payee decides by the expiry, partners answer within their limits, facts
are forwarded) is a duty of the parties, stated in the prose, not an order to software. It appears as **assumptions** in reviews: "no honest party ends
short, provided neighbours answer within their declared limits and messages arrive within `deliveryBound`".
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

Constraints may use route terms (`position(e)`, `routeLength`). The model found the needed spacing grows when the
outcome must detour around a dark relay (`Step >= (3·Delay + 1)/2` in one shape). The model should restate that
finding in route terms, so a rule set can state it as a constraint.

## How a node decides to take part

1. Look up the rule set CID. Unknown → fetch the document, check its CID, then apply policy (below).
2. Check every `requires` block is implemented; ignore unknown `optional` ones.
3. Check the prose CID is acceptable.
4. Check each proposed value is in range, within the node's own limits, and that all constraints hold.
5. Decide whether it can live within the declared limits for this lift (e.g. stay online until its deadline).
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
within their limits, facts are forwarded, messages arrive within `deliveryBound`). A commit that reaches a relay
after that relay's own release deadline leaves it short permanently (release outranks commit). This needs both
"not my give committed" and the chit carrying its proof; without them the loss has a second, spurious path.
Barring the payee from releasing its own tally closes the payee's race against itself, which the repairable
ranking otherwise allows. See `findings/local-lift.md` § 13.48972 and `findings/leading-mix.md` § Audit
re-check (13.6335).

## Guarantees proved once for the language

- **Convergence.** Values are a function of the fact set and the rank always picks one winner, so every node that
  holds the same facts computes the same values. This holds by construction; the general model should confirm
  it once. Each rule set's review then concentrates on harm and on when values become final.
- **Finality is computable.** From the licences and rank, an evaluator can tell whether any outranking fact can
  still be signed.
- **Decidability.** Every condition and constraint is checkable in bounded time, and verifiable by the tally
  schema's checks.

## Open

- Whether the vocabulary is a fixed set of building blocks (as above) or a small predicate language in the style
  of Miniscript / Crypto-Conditions. The draft is the former with a predicate flavour; the expressiveness test
  decides.
- Choices between rule sets are not decided once: each answer is its own rule set, and the formal model
  measures them side by side (`formal/findings/summary.md` § Where we stand). Still being measured:
  - what a late commit costs: a final release (the relay short), a repairable one (an overlift; the payee barred
    from releasing its own tally), a partition unwind (a reversal wave toward the payee, shipping on the payer's
    confirmation), or a human stall (an override signed with a higher-security key). All four are now measured
    (`formal/findings/summary.md` § Where we stand). The guarded `rank` form expresses all of them; the last two
    need multi-signed facts and **key classes** **(new)**.
  - whether an agreed finality (a full `closed` set, a secession, a human override) outranks a later
    double-signature proof (measured both ways for all three). Below keeps "nothing below a double-signature proof is strictly final"; above lets a
    proven double signer escape recovery and, for `closed`, can leave honest parties split for good.
- Which existing fields this replaces: `ConsensusMethod` and `liftContract` on the record and `UniQuery`.

## Appendix: the analysed designs in the draft language

The expressiveness test: every settlement design the formal model studied
([`formal/findings/summary.md`](../formal/findings/summary.md)), written as a rule set. Only the parts that differ
from earlier entries are shown. Terms marked **(new)** are not yet in the vocabulary; they are listed with the
other gaps at the end.

### A1. Corrected majority (a refusal is grounds to vote void; settle on a count)

```yaml
deciders:
  commit: and(all(promise, participant), countx(vote.commit, voter) >= commitNeed)
  void:   countx(vote.void, voter) >= voidNeed
params:
  commitNeed: { type: int, scope: lift, from: originator }
  voidNeed:   { type: int, scope: lift, from: originator }
constraints:
  - commitNeed + voidNeed > |voter|          # no single view holds both outcomes
  - commitNeed + voidNeed <= |voter| + 1     # a full honest turnout always decides
```

- `countx`: count distinct signers, **excluding** any who signed both faces (TallyNet's `'neither'` rule).
- Tolerance to `f` lying voters is `commitNeed + voidNeed − |voter| > f`. It's a property a review reports, not a
  constraint, since `f` is not a parameter anyone sets.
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
  reassert(e): { by: either(e), requires: and(present(timeout(e)), holds(self, commit-proof)) }
rank:
  - if: present(reassert(e)), then: value     # commit outranks timeout
  - if: present(timeout(e)),  then: none
  - if: state(e) = committed, then: value
  - else: none
```

- Expressible, given `either(e)` **(new)** (either partner) and `self`. The timeout is signed by the giver alone,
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
4. **Delivery is behaviour.** Push, pull, contact points and the closing link decide who *learns* an outcome,
   not which facts are valid, so they fall outside the language. A rule set can still require something checkable
   in the record's topology, e.g. "every voter publishes a contact point". Needs topology conditions **(new)**.
5. **Proof-strength variants** (`equiv-any`, `equiv-submajority`, `void-set`) change the safety class
   (submajority can strand a half-run unwind). By the rule in § Parameters they belong inside the hash as
   distinct conditions, not an enum parameter. A3 should be split into three rule sets.
6. **New terms needed:**
   - route and membership terms: `seat(member)`, `anchor(x)`, `nominator(member)`, `prev(e)`, `give(member)`,
     `receive(member)`, `either(e)`, `self`
   - facts and counting: `commit-proof` (shorthand for the lift's commit condition held in full)
   - from A10: chained facts (`link` naming its predecessor, `chain(…) complete`), arcs (`arc(a, b)`,
     `internal(e, arc)`), and a cross-lift reference for healing lifts. The models confirmed chained facts and
     arcs are needed and sufficient (an arc must be contiguous, proper and in route order); `closed` needs
     nothing new; the cross-lift reference was not modelled.
   - from the late-commit studies (`formal/findings/partition-unwind.md`, `human-stall.md`, `untested-ideas.md`
     § 13.66): a tally-state term over a neighbour (`state(prev(e))`); **multi-signed facts** — a two-signed
     `reverse`, a two-signed `stall`, a joint `override` — where today's facts are single-signer;
     **key classes** (`signed(override, high)`: a fact valid only under a named key level); a payer-signed
     `release-request` referenced from `release(e)`; a `names-stuck-party` reference on `secede` (it names, it
     proves nothing); and one **ranking tag** for agreed finality (closure, secession, override) vs a later
     double-signature proof, shared rather than per design.
   - from the seal and escalation-ladder studies (`formal/findings/seal-phase.md`, `escalation-ladder.md`):
     - **key classes in licences**: a licence names the key level its fact must be signed under; the current
       licence has only `by`.
     - **stronger keys bound into the lift**: to check a remote participant's high-key signature, the tally
       schema needs that key from the record, so each participant names its high public key in its `promise`.
     - **declared conflicting pairs**: `double(role, phase)` covers the two faces of one phase; the ladder needs
       a seal and a void vote by the same signer to count as equivocation, so a rule set declares which fact
       pairs conflict.
     - **a participant count**: a strict majority with no division is a parameter `VoidNeed` with the
       constraint `2 × VoidNeed > count(participant)`, which needs the count as a term.
     - **a human-action marker on licences**: which licences an app should offer to a person, separate from key
       class (not every human step needs the stronger key).
     - none of these depends on order; the roll call's answer window is app and prose, not a rule (absence is
       never tested), which is why the ladder decides on a fixed count.
   - confirmed **not expressible**: an evidence-backed "deadbeat" check (it needs the stuck party's own
     signature, which by definition never comes), and a quorum whose meaning depends on which facts existed
     when each half was signed (an any-one override's winner, a stalled-partners quorum at 4+ parties). Both
     depend on order, which § Facts form a set excludes.

**Verdict.** Every analysed design can be written with the additions in gap 6, ChipNet only in its order-free
form. With arrival order excluded and absence replaced by agreed timeouts, every expressible rule set converges by
construction; what a review must then establish is harm, and when values become final.
