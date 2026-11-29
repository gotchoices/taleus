---
provides: ["screen:Notifications"]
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
  - design/stories/mobile/43-notifications.md
  - design/generated/mobile/screens/Notifications.md
depHashes: {}
---

# Consolidation: Notifications

## What was built

| File | Role |
|------|------|
| `apps/mobile/src/screens/Notifications.tsx` | The screen |
| `apps/mobile/src/data/notifications.ts` | `readNotifications`, delegating to the active model |
| `taleus-model/src/notifications.ts` | `NotificationSettings`: `canNotify`, `hasAlwaysOnDevice` |
| `taleus-model/src/mock/notifications.ts` | `canNotify: false`; `hasAlwaysOnDevice` from the mock devices |
| `mock/data/notifications.meta.json` | Namespace metadata only: there is no notifications fixture |
| `mock/data/party.{happy,single-device}.json` | Read through devices: a node that stays on, or only a phone (`empty`) |

## Decisions

- **The screen promises nothing.** Sereus cannot yet wake a sleeping phone, and the check-in
  reminder and running-app notice need a local-notification library this build does not have. So
  there is no switch or option on the screen at all: an offered control that does nothing would
  break "no control leads nowhere".
- **What reaches you today** (`notifications-outline`, ⓘ `notifications-today`): the visible
  statement "This app raises no notices yet. What needs you waits in the Attention tab until you
  look" (or, once `canNotify` is true, that it tells the party while running), and an `OpenableRow`
  (`alert-circle-outline`, "Needs you") into `AttentionTab > Attention`. The plain statement of what
  the app does is not help, so it is not folded.
- **Behind ⓘ:** `notifications-coming` ("What is coming": a check-in reminder, off until turned on,
  and a notice while running, neither showing amounts or names on a lock screen) and
  `notifications-sleeping` ("Why a sleeping phone is not told", story 43 path D). The
  `notifications-today` text carries that automatic settling never asks (path A).
- **A party with nothing that stays on is pointed at a node**, not at a setting: an `OpenableRow`
  (`server-outline`, "Add a node") into `Cadre`, absent when `hasAlwaysOnDevice` is true. A node
  keeps tallies working while the phone sleeps; it does not wake the phone, and the sleeping
  explanation says so.

## Not built here

Every notice. No check-in reminder (steps 1-4), no notice while running (step 5), no permission
request, no lock-screen form (path B), no refusal handling (path C), no stale-notice landing
(path E). All wait on a local-notification library; push wake waits on Sereus.

## Validation

`__tests__/notifications.test.tsx`, 5 tests: no notice promised and no switch offered, the Attention
row, the sleeping-phone and automatic-settling explanations, a phone-only party pointed at `Cadre`,
and a party with a node that stays on not offered one.
