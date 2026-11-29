---
provides: ["screen:Welcome"]
mocks: [party]
dependsOn:
  - design/specs/project.md
  - design/specs/domain/interfaces.md
  - design/specs/mobile/navigation.md
  - design/specs/mobile/screens/index.md
  - design/specs/mobile/global/ui.md
  - design/specs/mobile/global/i18n.md
  - design/specs/mobile/global/toolchain.md
  - design/generated/mobile/foundation.md
  - design/stories/mobile/10-first-run.md
  - design/generated/mobile/screens/Welcome.md
depHashes: {}
---

# Consolidation: Welcome

Built from story 10 steps 1–3; no screen spec. The first screen of the onboarding stack, shown while
there is no named identity (`isOnboarded`).

## What was built

| File | Role |
|------|------|
| `apps/mobile/src/screens/Welcome.tsx` | What Taleus is, before anything is asked |
| `apps/mobile/src/data/party.ts` | `createIdentity` (and `readParty` for the gate) |
| `apps/mobile/src/session/index.tsx` | Whether a party exists and is named; the state the navigator gates on |
| `mock/data/party.first-run.json` | `party: null`: no identity yet |

## Decisions

- **The explanation comes before the identity** (path D). Welcome reads with no identity in existence;
  creating one is a consequence of choosing to continue. The alternative, creating silently on launch,
  fails the story.
- **Layout:** a large "Taleus" title, then three lines, all visible: a tally is a running account
  between you and one other person; value here is what people owe each other, not money sitting in
  an account; setting up obliges you to nobody. Then **Get started** (`arrow-forward`).
- **No ⓘ here.** These lines are the explanation the story asks for at step 2, and the second and
  third are statements about value and obligation that stay visible under the help rule. Help for
  `tally` is met later, on the screens that use the term.
- **Two screens, not one.** Welcome tells; `ChooseName` carries the rest of the telling and the one
  ask, so the ask never competes with prose.
- **Get started creates the identity and moves on.** `createIdentity` needs no choice and no network
  (path C), so there is no pending or offline state; the button is inert while it runs. A failure (or
  a throw, described with `describeThrown`) shows `Failed` "Setup could not finish", and retry returns
  to the screen.
- **`party: null` is a value, not an error**: the model returns `Result<Party | null>`.

## Not built here

- Continuing as an existing identity on a replacement or second phone (path B, stories 13 and 50):
  no affordance, since none would lead anywhere yet.
- Publishing a standing invitation before holding any tally (path E) is `StandingInvitation`'s.
- Path A, arriving through an invitation, is handled by the session: a link that arrives during first
  run is held and delivered once the tabs mount.

## Validation

`__tests__/onboarding.test.tsx`: no identity is a real answer, not an error; an identity is created
with no choices; Welcome is readable without creating anything and creates the identity only on Get
started, then goes to `ChooseName`; an established identity skips first run.
