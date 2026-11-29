---
provides: ["screen:Scan"]
mocks: []
dependsOn:
  - design/specs/project.md
  - design/specs/domain/interfaces.md
  - design/specs/mobile/navigation.md
  - design/specs/mobile/screens/index.md
  - design/specs/mobile/screens/scan.md
  - design/specs/mobile/global/ui.md
  - design/specs/mobile/global/i18n.md
  - design/specs/mobile/global/toolchain.md
  - design/generated/mobile/foundation.md
  - design/stories/mobile/01-invite-a-partner.md
  - design/stories/mobile/02-respond-to-an-invitation.md
  - design/stories/mobile/21-ask-to-be-paid.md
  - design/stories/mobile/30-pay-through-the-network.md
  - design/generated/mobile/screens/Scan.md
depHashes: {}
---

# Consolidation: Scan

Built from `specs/mobile/screens/scan.md` and story 02. It reads no fixture: what it opens is read by
`ReviewInvitation`.

## What was built

| File | Role |
|------|------|
| `apps/mobile/src/screens/Scan.tsx` | Open an invitation handed over in person: camera or pasted link |
| `apps/mobile/src/components/CodeCamera.tsx` | The camera: permission, one report per distinct code, a frame when it cannot run |
| `apps/mobile/src/data/inviteLink.ts` | `inviteToken`: the token from an invitation link, or nothing |

## Decisions

- **Two ways in, on one screen:** a **Scan their code** card (`camera-outline`) holding the camera,
  and an **Or paste their link** card (`clipboard-outline`) with the field ("Invitation link", note
  "The link they sent you, as it arrived") and **Open it** (`open-outline`), live once something is
  pasted. The paste field works when the camera does not (refused, missing, emulator).
- **An invitation opens `ReviewInvitation`; nothing is accepted here.** A scanned code counts when
  `inviteToken` reads it. Pasted text may be the link or the bare invitation; it is passed on as is,
  and `ReviewInvitation` says plainly when it is not one. The app does not repeat the engine's token
  format to second-guess it.
- **A code that is not an invitation is named** ("That code is not a Taleus invitation"), opens
  nothing, and the camera keeps looking.
- **Camera** (react-native-vision-camera with its ML Kit barcode scanner): runs only while the screen
  is focused (`useIsFocused`); each distinct code is reported once, since the camera reports the same
  code many times a second. Permission is asked on mount with one line on why; refused, the frame
  says how to allow it in the phone's settings; no camera says to paste instead.
  `android.permission.CAMERA` and `NSCameraUsageDescription` are declared.
- **No ⓘ here**: the camera's own lines are the only explanation needed, and they stay visible.
- Reached from the tally list's empty state ("I have an invitation"); the route sits in the TALLIES
  stack.

## Not built here

- Requests, standing codes and agreements' codes (navigation lists them for `Scan`; stories 01 path F,
  21, 30).
- Modal presentation from the PAY tab and from `CreateInvitation`'s agreement choice: the PAY tab does
  not exist, and with tallies present the list offers no way here.

## Validation

`__tests__/scan.test.tsx`: a scanned invitation link opens the review; a foreign code is named and
opens nothing; a pasted link and pasted invitation text both open it; the empty list's "I have an
invitation" goes here. The camera packages are mocked in `jest.setup.js`.
