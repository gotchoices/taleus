# Toolchain Spec

language: ts
runtime: bare
packageManager: yarn
reactNative: 0.87
navigation: react-navigation (native-stack per tab, bottom-tabs)
state: none — screens read through the data adapters; React context for what is genuinely app-wide
i18n: i18next + react-i18next (device locale via react-native-localize)
icons: Ionicons (`@react-native-vector-icons/ionicons`)
vectorGraphics: react-native-svg — for the chit mark, and drawn marks generally

notes:
- No HTTP client: all state comes from the taleus engine (`design/specs/domain/interfaces.md`).
- React Native 0.84 is the floor: current libraries need its codegen.
- No global store: the data adapters are the source, React context covers theme and locale.
  Revisit only when a story forces it.
- Runtime and build workarounds (Hermes `Intl` polyfills, babel plugins) are recorded in
  `design/generated/mobile/foundation.md`.
