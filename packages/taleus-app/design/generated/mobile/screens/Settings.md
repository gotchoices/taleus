---
provides: ["screen:Settings"]
mocks: [settings]
dependsOn:
  - design/specs/project.md
  - design/specs/domain/interfaces.md
  - design/specs/domain/rules.md
  - design/specs/domain/amounts.md
  - design/specs/mobile/navigation.md
  - design/specs/mobile/screens/index.md
  - design/specs/mobile/global/ui.md
  - design/specs/mobile/global/i18n.md
  - design/specs/mobile/global/toolchain.md
  - design/generated/mobile/foundation.md
  - design/stories/mobile/42-settings.md
  - design/generated/mobile/screens/Settings.md
depHashes: {}
---

# Consolidation: Settings

## What was built

| File | Role |
|------|------|
| `apps/mobile/src/screens/Settings.tsx` | The screen: the SETTINGS tab root |
| `apps/mobile/src/data/settings.ts` | `readSettings` / `writeSettings`, delegating to the active model |
| `taleus-model` `settings` area | The `Settings` shape, including `travels`, `explanations` and `explained` |
| `apps/mobile/src/hooks/usePreferences.ts` | Applies stored preferences (locale, unit style, theme, help mode) before the first paint |
| `apps/mobile/src/help/index.tsx` | `useHelp()`; this screen is where `help.setMode` is offered |
| `mock/data/settings.happy.json` | Locale, display unit, unit style, appearance, explanations, units held, `travels: true` |

## Decisions

- **Saving to your other cadrons.** A `SavingLine` heads the screen: while a change to the party's
  records has yet to reach their other cadrons it says so, and nothing once it has
  (`global/ui.md` § The party's own records).
- **Places first, preferences after.** One card of `OpenableRow`s leads the screen, each with its
  icon and a one-line note, in the order Profile (`person-circle-outline`), Cadre
  (`git-network-outline`), Keys and recovery (`key-outline`), Standing invitation
  (`qr-code-outline`), Notifications (`notifications-outline`), Trusted publishers
  (`ribbon-outline`). The list is the `PLACES` constant; every row leads to a built screen.
- **Grouped by what follows the party** (story 42 steps 6-7). When `travels` is true the language,
  display-unit and unit-style cards sit under "Follows you" and appearance and explanations under
  "This device"; when false, everything sits under "This device". Either way an `Explain` under the
  group heading says why (`settings-follows` or `settings-device-only`), so the screen never implies
  choices travel where they cannot (an engine with no cadre keeps no portfolio).
- **Cards lead with icons and carry their explanation behind ⓘ.** Language (`language-outline`,
  `settings-language`: counterparty text stays quoted, an agreement stays in its signed language),
  Display unit (`calculator-outline`, `display-unit`), Write units as (`pricetag-outline`,
  `settings-unit-style`), Appearance (`contrast-outline`, no help: it needs none), Explanations
  (`information-circle-outline`, `settings-explanations`).
- **Facts that stay visible.** "The only language so far" when one locale exists (path A), and the
  no-rate warning with a "Set your rates" action into `PositionTab > ExchangeRates` when the chosen
  display unit is unpriced (path B). The warning is about what overall figures can show, so it is
  never folded.
- **Mark or code shows the figure itself.** Each option renders 180½ of the display unit (or the
  first unit held) through `Amount`'s `unitStyle` override, so the choice is between two figures
  rather than two descriptions.
- **Explanations: fold once read, or keep open.** A `Segmented` over `ExplanationMode`; `setMode`
  writes `explanations` through the settings model, and `HelpProvider` records `explained` concepts
  the same way.
- **What is not a preference is named.** A closing `Explain` (`settings-not-here`, labelled "Credit
  limits and trading settings") says credit limits are tally terms and value movement is a signed
  permission (path C).
- A preference is applied where it is read (`setLocale`, `setUnitStyle`, `setChoice`) and then
  stored, and the screen reloads from the model.

## Not built here

Contributing translations (path A step 2) has no route to point at.
Story 42's `empty` and `error` variants have no fixture: `empty` is these defaults, and both error
states are reached by interaction.

## Validation

`__tests__/settings.test.tsx`, 10 tests: grouping by follows-party vs device, the device-only
statement, the place rows and their navigation (including `RecoverySetup`), the language note, the
unpriced display unit, per-tally units not offered, the explanations mode being stored, mark vs code
reaching every figure, non-preferences named, and stored choices.
