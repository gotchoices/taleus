---
provides: ["screen:RecoverySetup"]
mocks: [recovery, party]
dependsOn:
  - design/specs/project.md
  - design/specs/domain/interfaces.md
  - design/specs/mobile/navigation.md
  - design/specs/mobile/screens/index.md
  - design/specs/mobile/global/ui.md
  - design/specs/mobile/global/i18n.md
  - design/specs/mobile/global/toolchain.md
  - design/generated/mobile/foundation.md
  - design/stories/mobile/12-keys-and-backup.md
  - design/stories/mobile/50-recover-after-losing-a-device.md
  - design/generated/mobile/screens/RecoverySetup.md
depHashes: {}
---

# Consolidation: RecoverySetup

## What was built

| File | Role |
|------|------|
| `apps/mobile/src/screens/RecoverySetup.tsx` | The screen ("Keys and recovery"), with local `ExportOwnerKey`, `RecoveryKeys`, `KeyRow`, `SecretText` |
| `apps/mobile/src/data/recovery.ts` | `readRecovery`, `exportOwnerKey`, `createRecoveryKey`, `withdrawRecoveryKey` |
| `taleus-model/src/recovery.ts` | `Recovery` (`ownerHere`, `cadrons`, `alwaysOnElsewhere`, `keys`) and `RecoveryModel` |
| `taleus-model/src/mock/recovery.ts` | Fixture keys plus in-memory mints and withdrawals; `cadrons` and `alwaysOnElsewhere` read from the mock devices |
| `apps/mobile/src/data/cadre-client.ts` | `CadrePort.exportOwnerKey` / `recoveryKeys` / `createRecoveryKey` / `withdrawRecoveryKey` over the phone node (`exportOwnerKey`, `listOwnerGrants`, `createOwnerGrant`, `withdrawOwnerGrant`); `ownerHere` from cadre status |
| `mock/data/recovery.{happy,empty}.json` | One recovery key noted as kept in a safe; and none |

Reached from the Settings row "Keys and recovery".

## Decisions

- **Layout.** A "What protects you" card, then "Export the owner key", then "Recovery keys", then a
  closing `Explain` for total loss.
- **What protects you** (`shield-checkmark-outline`, ⓘ `recovery-today`): the owner key on this
  device or not, the count of live recovery keys, and an `OpenableRow` with the cadron count into
  `Cadre` (story 12 steps 1, 6). With one cadron and no live key, a visible warning says losing this
  phone loses the ability to act (path A). Statements about loss stay visible; the explanation of
  the three protections is behind the ⓘ.
- **Export the owner key** (`key-outline`, ⓘ `owner-key`). Offered only locked: a passphrase of at
  least eight characters, entered twice, with the passphrase note visible (step 4). The export text
  is shown once, selectable, with how to keep it, until "I have kept it".
- **Recovery keys** (`document-lock-outline`, ⓘ `recovery-key`). Each key a row with its label and
  "Can be used" or "Withdrawn", and a withdraw icon on live ones (step 4). Making one asks where it
  will be kept (the label); the key text is shown once with "keep it like cash" visible. When no
  other cadron stays on, a visible warning says a recovery key has nothing to rejoin through yet —
  said when making one, not when needing it (path C 1.3).
- **Without an owner key here**, both actions are disabled and a caption says to use the cadron that
  set up the cadre.
- **Total loss** is an `Explain` (`recovery-total-loss`): value owed is not lost, the ability to act
  is, and recovery is arranged with partners outside the app (path D, story 50 path B). No button
  pretends otherwise.
- **Engine mapping.** A recovery key is a Sereus owner grant with no expiry and one use; grants with
  an expiry are for handing to a device in hand and are filtered out. Phone-node exceptions become
  failures by their `code`; `unsupported` and `passphrase-required` get their own words.

## Not built here

Rejoining a cadre with a recovery key on a fresh install (story 12 path C, story 50 path A): there
is no entry for a recovery key in first run. Reminders that grow with the value at stake and name
the party's actual tallies (path A 3.2-3.3). Refusing removal of the last owner key (path F) beyond
the last-cadron refusal on `Cadre`. Withdrawing a recovery key has no confirmation step.

## Validation

No dedicated test file. `__tests__/settings.test.tsx` covers the Settings row navigating to
`RecoverySetup`; `taleus-model`'s `mock/mock.test.ts` only checks that `readRecovery` answers under every variant.
