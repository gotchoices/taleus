---
provides: ["screen:Cadre"]
mocks: [party]
dependsOn:
  - design/specs/project.md
  - design/specs/domain/interfaces.md
  - design/specs/domain/rules.md
  - design/specs/mobile/navigation.md
  - design/specs/mobile/screens/index.md
  - design/specs/mobile/global/ui.md
  - design/specs/mobile/global/i18n.md
  - design/specs/mobile/global/toolchain.md
  - design/generated/mobile/foundation.md
  - design/stories/mobile/13-my-devices.md
  - design/stories/mobile/14-my-cadre.md
  - design/stories/mobile/51-change-my-address.md
  - design/generated/mobile/screens/Cadre.md
depHashes: {}
---

# Consolidation: Cadre

## What was built

| File | Role |
|------|------|
| `apps/mobile/src/screens/Cadre.tsx` | The screen, with local `CadronRow`, `RenameRow`, `RemoveConfirm`, `AddNode`, `IconAction` |
| `apps/mobile/src/data/devices.ts` | `listDevices`, `renameDevice`, `planRetire`, `retireDevice`, `inspectNode`, `claimNode`, `isQuiet`, `quietFor` |
| `taleus-model/src/devices.ts` | `DevicesModel`, `CadrePort`, `CadreMachine`, `NodePreview`, `RetirePlan`, quiet threshold (14 days) |
| `taleus-model/src/mock/devices.ts` | Mock cadre over the party fixture; any `sereus-join:` text reads as a sample node |
| `apps/mobile/src/data/cadre-client.ts` | `cadrePort()` over `@serfab/cadre-client`: status, `planRemoval`, `removeMachine`, `inspectNodeCode`, `claimNode`, names via invitation preferences |
| `mock/data/party.{happy,single-device}.json` | Phone, tablet (quiet) and node; and a party with only the phone in hand (`empty`/`error` variants) |

This screen absorbs the old Devices screen: Sereus has one list of cadrons, so devices and nodes are
listed, named, removed and added in one place.

## Decisions

- **Layout.** An `Explain` for the cadre, then a "Cadrons" card, the removal confirmation when one
  is pending, a single consequence line, a "What lives where" card, the add-a-node action or card,
  and two closing `Explain`s.
- **Lean rows.** Each cadron shows a kind icon (`phone-portrait-outline`, `tablet-portrait-outline`,
  `server-outline`), its name (or "Unnamed cadron …id"), an "In hand" `Chip` on this device, a
  pencil to rename and a trash icon to remove. A presence dot (with an accessibility label) and one
  line: "Running now", "Connected", "Last seen <date>", or "Quiet for N days" in the warning colour
  once `isQuiet` (story 13 path B: how long, never why). An always-on cadron prefixes "Stays on".
- **Behind ⓘ:** `cadre` (what a cadre is), `cadron` (on the Cadrons card), `cadre-records` (tallies
  are strands both partners hold; that safety is borrowed), `node-code` (on the add card),
  `node-elsewhere` (story 14 path B, a friend's machine and its privacy cost),
  `cadre-nothing-to-arrange` (path D and story 51: no partner machines to add, disclosure is not
  addressing). The consequence of the cadre's shape is one of `cadre-one-phone` (only this phone),
  `cadre-no-node` (nothing stays on), or a plain line naming the node that stays on.
- **Visible, never folded:** the removal confirmation's warnings — tallies whose partner must admit
  the new key (and that the removed cadron can still read them until then), and "This leaves you
  one cadron" (story 14 step 7). Also "Your only cadron. It cannot be removed" and "Remove this one
  from another of your cadrons" on the row itself (story 13 paths D and E).
- **Removal is planned, then confirmed.** `planRetire` returns invitations withdrawn and tallies
  re-keyed now / later / by the partner (story 13 step 6, path C 1.4); a `not-an-owner` refusal is
  shown on the row. Removal does not need the cadron to answer (story 13 error variant).
- **Adding a node is code, preview, approve.** Paste a code, "Read it" calls `inspectNode`, the
  preview shows the node id tail, where it is reachable from, and the owner fingerprint it will
  show; "Add to my cadre" calls `claimNode`, which can take minutes. Failures map to specific texts
  (`invalid-node-code`, `node-unreachable`, `claim-refused`, `unsupported`).
- **Engine mapping.** `cadre-client.ts` maps `CadreMachine` from cadre-client status and
  `cadronPresence` (connected or recent counts as reachable); renaming stores names through cadre
  client's invitation preferences; closed strands in a removal plan are the tallies.

## Not built here

Scanning a node's QR code — only pasting is offered. Per-cadron owner-key status and what each
cadron contributes (durability, availability) are in the data but not shown. Who hosts a node is not
shown. Standing up a node, choosing a provider and its cost are the platform's (story 14 § Open).

## Validation

`__tests__/devices.test.tsx`, 15 tests: one list with the one in hand marked, terms explained on
first meeting, quiet cadrons, an always-on node credited, only-a-phone stated once, what lives where,
the one in hand removed elsewhere, removal planned and confirmed, the down-to-one warning, the last
cadron refused, an unreachable cadron removed anyway, connection shown, renaming, and adding and
claiming a node by its code.
