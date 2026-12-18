description: The contracts folder's README still tells people the contracts are an unpublished draft and describes the before-first-publish workflow, but the contracts have in fact been published and committed — so the instructions now mislead anyone working on them.
prereq:
files: contracts/README.md, contracts/.stroc-record.json, contracts/.stroc-archive/, contracts/draft.sh
difficulty: easy
----

## What's wrong

`contracts/README.md` describes the contract set as if it were still in the **pre-first-publish**
drafting phase, which it no longer is. Concretely, the repo is in the published state:

- `.stroc-record.json` is tracked by git and `.stroc-archive/` holds recorded versions.
- Git history shows `Contracts published` (3153ddb) and `Re-publish contracts` (3523228).
- The committed top-level documents (`Tally_Contract.yaml`, etc.) reference their clauses by **CID**,
  not by file link — the published form.

But the README still says, and instructs, the opposite:

- Line 31: **"Still a draft under review; nothing is published."** — false; the tally contract set
  is published.
- Lines 56–71 (the "Working on the documents" section): **"Until the first publish, do not commit
  `.stroc-record.json` or `.stroc-archive/`"** and "while drafting, the committed documents keep
  their includes as file links" — describes a phase that has passed. Per `draft.sh`'s own comment,
  once `.stroc-record.json` is tracked, `draft.sh` stops its link/unlink behaviour and stroc runs
  as-is; the README's drafting guidance now contradicts the actual tooling behaviour.

This is **pre-existing** drift (it predates the `tallynet-default-lift-contract` work, which only
added the lift-contract paragraphs). It was surfaced during review of that ticket but is a global
publication-state claim broader than that ticket's scope, so it is filed here rather than patched
half-way.

## The nuance to get right

It is not simply "change draft to published." The state is mixed:

- The **tally** contracts (`Tally_Contract*.yaml` and their clauses) **are** published and recorded.
- The **lift** contracts added by `tallynet-default-lift-contract` (`Lift_Contract.yaml`,
  `Lift_Settlement.yaml`, `Lift_Equivocation.yaml`) are **not** yet in `.stroc-record.json` — they
  are genuine drafts awaiting a human `./publish.sh` run, and their own file headers correctly say
  "Draft; not yet published."

So the corrected README should state that the set is published, that the record/archive are committed
and must stay committed, point drafting newcomers at the post-publish workflow (`stroc status` /
`stroc update` via `draft.sh`, which now passes stroc through unchanged), and note that newly added
documents remain drafts until the next publish. Don't claim the lift contracts are published when
they are not.

## Acceptance

- No statement in `contracts/README.md` claims nothing is published.
- The "Working on the documents" section describes the current (post-first-publish) workflow, with
  no leftover "until the first publish, do not commit …" guidance presented as current.
- The distinction between the already-published tally contracts and the not-yet-published lift
  contracts is stated accurately.
