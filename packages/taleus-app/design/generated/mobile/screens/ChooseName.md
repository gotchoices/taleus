---
provides: ["screen:ChooseName"]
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
  - design/stories/mobile/11-my-profile-and-disclosure.md
  - design/stories/mobile/12-keys-and-backup.md
  - design/generated/mobile/screens/ChooseName.md
depHashes: {}
---

# Consolidation: ChooseName

Built from story 10 steps 3–5 and story 11; no screen spec. The second onboarding screen; the
`naming` party variant (an identity with no name) makes it reachable for review.

## What was built

| File | Role |
|------|------|
| `apps/mobile/src/screens/ChooseName.tsx` | Told the identity exists, then asked for a name |
| `apps/mobile/src/data/party.ts` | `setDisplayName` |
| `apps/mobile/src/navigation/index.tsx` | The onboarding stack and the gate (`isOnboarded`) that replaces it with the tabs |
| `mock/data/party.naming.json` | An identity whose `displayName` is empty |

## Decisions

- **Told, then asked.** A **Your identity** card (`key-outline`) comes first: "Your owner key has been
  made, on this device", using the vocabulary's term for what was made (step 3, told rather than
  asked), and "Before you hold anything of value, protect it: Settings › Keys and recovery" (step 4).
  Then the one ask, "What should people you tally with see?".
- **Behind ⓘ:** `owner-key` on the identity card (what the key does, where it lives, export and
  recovery keys). It is open on first meeting, which is normally here.
- **Always visible:** that the key was made on this device and should be protected before holding
  value (it decides what losing the phone costs); "Nothing else is needed yet… you will be told who is
  asking" (story 11's promise, which makes deferring everything else honest); and "A name is needed
  before you can continue" while the field is empty.
- **The name is required; nothing else is.** No optional field at all, not even a skippable one.
  **Continue** (`arrow-forward`) is inert without a trimmed name or while saving; the keyboard's done
  key saves too.
- **A name is the first disclosure.** `setDisplayName` writes it into `disclosed` as well (story 11
  step 1).
- **First run is complete when the identity has a name** (`isOnboarded`), not when it exists; that is
  what lets Welcome create one and still keep the party here. `onDone` lets the gate move on.
- A failed save shows "That name could not be saved" with the error, in place.
- **The gate:** the tabs do not exist during first run, so a deep link arriving then is held by the
  session (`whenLinkArrives`) and delivered once they mount (story 10 path A). The onboarding stack
  has no linking config. `applyLaunchParams` runs at the head of the session's load, so a `?variant=`
  launch parameter applies before the party is read.

## Not built here

- Everything else about a profile (what is held, what was disclosed to whom) is `Profile` and
  `DisclosureView`.
- Protecting the owner key is `RecoverySetup`, named here only by its Settings path.

## Validation

`__tests__/onboarding.test.tsx`: first run is incomplete until a name is on the identity, and the name
is the only thing disclosed; ChooseName will not continue without a name, trims it, saves it and
reports done.
