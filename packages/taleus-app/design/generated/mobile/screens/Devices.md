---
provides: ["screen:Devices"]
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
  - design/stories/mobile/12-keys-and-backup.md
  - design/generated/mobile/screens/Devices.md
depHashes: {}
---

# Consolidation: Devices

## What was built

| File | Role |
|------|------|
| `apps/mobile/src/screens/Devices.tsx` | The screen |
| `apps/mobile/src/data/devices.ts` | List, rename, retire, plan a retire, add; quiet-for; `hasAlwaysOn` |
| `apps/mobile/src/data/cadre-client.ts` | Engine mode: the model's `CadrePort` over `@serfab/cadre-client` |
| `apps/mobile/src/data/party.ts` | `Device` gained kind, contribution, hosting, participation |
| `mock/data/party.{happy,single-device}.json` | Three machines, and one |

`Settings` gained the row. Story 43 pointed at this screen in prose last slice and could not link.

## Decisions

- **The screen exists to teach one thing.** Settling with people the party is not directly connected
  to happens by itself, but only while something of theirs is awake — and a phone asleep in a pocket
  is not that. Nothing else on the screen tells them; they have no way to work it out from balances
  that move when they are looking and sit still when they are not.
- **Having only a phone is a consequence, not a defect.** Path A. Stated as what they miss — trades
  that could have settled overnight waiting for them — with "nothing is broken" said out loud. The
  fix is offered once, in the same card, and not repeated.
- **How long, never why.** Path B. A quiet device shows the count of days and says explicitly that
  unplugged, out of signal and gone for good are indistinguishable from here. Guessing on the party's
  behalf would be worse than silence.
- **Retiring is described before it is offered.** It stops future acts and undoes nothing already
  done, and it can be done from any other device — which is what makes it the right first move for a
  phone somebody else is holding (path C).
- **Retiring needs no answer from the device.** In engine mode it is `@serfab/cadre-client`'s
  complete removal, which works from the cadre's records, so a stolen or quiet device is retired the
  same as any other (path C). The last device is refused outright with the reason (path D).
- **Confirmed with what else it changes** (step 8). The trash icon asks the model for a plan
  (`planRetire`), and a confirmation card in place of the device's says what retiring withdraws and
  re-keys, in tallies: replaced now, later on another device of the party's, or waiting on the
  tally's other party to accept the new key (path C 1.4, the one shown as a warning). A count of
  zero says nothing. Only the confirmation retires.
- **Not offered on the device in hand** (path F). It is retired from another device; its card says
  so in place of a retire action. A device that holds no owner key is told it cannot retire others.
- **Icons in the card's top row, as `ser/chat` does it**: a pencil to rename, a trash can to retire,
  and a dot before the name of every other device — reachable now or not answering — so presence
  reads at a glance (step 2). An unnamed machine shows a short form of its id until it is named.
- **The provisioning is not invented.** Story 13 § Open leaves what an always-available device is, and
  how a party stands one up, to the platform. Adding one records the decision and says so.

## Not built here

Anything about keys themselves (story 12) — what this phone is actually holding, and recovery.
`RecoverySetup` is deferred on off-device custody. Story 50's loss-and-recovery half depends on the
same decision.

## Validation

- `npx tsc --noEmit` clean; `npx jest` 166 tests in 18 suites; `npm run lint` no errors.
- Eleven tests in `__tests__/devices.test.tsx`.
- Captured on `emulator-5566`.
