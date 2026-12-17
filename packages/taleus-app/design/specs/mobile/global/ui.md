# UI (Mobile)

Shared visual foundations. Screens reference tokens by name, never raw hex.

## Decisions

- **Theme**: user-selectable — system | light | dark
- **Icon set**: Ionicons (as in the sibling Sereus apps); feature specs name the icons they use
- **UI kit**: none — plain React Native components
- **Brand mark**: the logo (`docs/images/logo4.svg`, indigo diamond + tally-stick handover) appears
  once — as the header-left mark on the `TallyList` root, ~26pt, `accessibilityLabel` "Taleus",
  decorative. The in-app PNG and the launcher icons are generated from it by
  `apps/mobile/scripts/logo-gen-*.sh`

## Colors (semantic tokens)

`accent` is the brand color — a deep indigo, chosen to sit apart from Sereus Health
(monochrome) and Sereus Chat (green). `positive` / `negative` carry the direction of a value;
stories decide when a value counts as which.

Light:
- background: #ffffff   surface: #ffffff    surfaceAlt: #f3f4f8
- textPrimary: #111111  textSecondary: #555555
- border: #e2e2e2
- accent: #4a3fbf       accentText: #ffffff
- positive: #1a7f5a     negative: #b3261e   bannerError: #ffeeee

Dark:
- background: #000000   surface: #111111    surfaceAlt: #1b1c24
- textPrimary: #eeeeee  textSecondary: #bbbbbb
- border: #2a2d31
- accent: #8f86f0       accentText: #131033
- positive: #37b283     negative: #f2b8b5   bannerError: #330000

## Spacing scale

4, 8, 12, 16, 20, 24

## Typography

- Title: 20 / 600
- Body: 16 / 400
- Caption: 14 / 400 — explanations ([Words and help](#words-and-help))
- Small: 12 / 400 — metadata only (dates, who signed, ageing)

Explanations do not get the metadata size: when one is showing, it is there to be read.

## Words and help

The app teaches the party the language of Taleus and Sereus as they go, rather than avoiding it.
A party who has learned it should be able to move through the app quickly; a party who has not
should always be one tap from an explanation.

- **Names are the real terms.** Titles, rows, buttons and chips use the term from the
  [vocabulary](../../domain/interfaces.md#vocabulary) — Cadre, Cadron, Node, Strand, Owner key,
  Standing invitation — never a paraphrase standing in for it. A screen's title is the real term
  for its story's subject (Cadre, not My cadre) unless a screen spec says otherwise.
- **Explanations sit beside the term, not in place of it.** The gentle, plain-language voice of the
  stories is kept: it is the explanation, written under or behind the name.
- **Lean by default, help on demand.** A screen shows icons, names, figures and state. Anything
  that needs explaining carries an ⓘ (or answers a long press) that opens its explanation in place.
  The first time a party meets a concept, its explanation is shown expanded; once read, it
  collapses to the ⓘ. A setting, **Show explanations**, keeps them all expanded for a party who
  wants that.
- **Never hidden: what money depends on.** Explanations that prevent a mistake with value — an
  estimate is not a balance, credit is not value held, an act is not yet delivered — stay visible
  however expert the party is. These are statements of fact on the figure, not help.
- **Explanations come from one place.** Each term has one explanation, reused wherever the
  term appears, so the app does not explain the same thing five ways.

## Amounts

**How an amount is written is not this file's decision** — see
[`domain/amounts.md`](../../domain/amounts.md), which every Taleus target follows: whole part at full
size, fraction smaller and raised over a bar, and no decimal point anywhere. This file owns only how
that figure is sized and coloured.

Every amount appears with its unit of account — a party holds tallies in more than one
(`design/specs/domain/rules.md`). The whole part uses tabular figures so columns align; the fraction
is fixed-width per unit, so it aligns too.

Figures converted into the display unit are estimates and are marked as such, distinctly enough
that an estimate is never mistaken for a signed balance: a leading `≈` and the secondary text
color, so the difference survives a glance and a greyscale screen.

**Direction is never carried by color alone.** Wherever an amount has a side, it appears in words
and as a sign or arrow, with color as the third cue. A reader who cannot distinguish the colors
loses nothing.

## Where an act stands (durability mark)

Story 15's states (`design/specs/domain/rules.md` § Delivery) are drawn as a small dial, the same
mark Sereus Chat puts on a message, so the Sereus apps read alike. It fills clockwise from twelve
o'clock as one of the party's own acts gets safer; the fill tells the story and color is kept for
exceptions:

| State | Dial |
|-------|------|
| `waiting` | a quarter |
| `sending` | half |
| `here-only` | three quarters |
| `unconfirmed` | three quarters, dimmed (never "stuck") |
| `delivered` | full while it is seen to arrive, then gone: delivered says nothing |
| *may not go through* | the dial's ring in `negative` |

- **Lists wear the dial; details wear the words.** A row in a list (history entries and requests,
  a tally's own pending work) shows the dial alone, in the metadata color, ~12pt. A screen about
  one act (entry, request, close) shows the dial at the head of its chip, with the words and the
  note as now. The dial's accessibility label is always the words.
- **A tally carries the least-filled dial of what is on its way.** On the tally list, the chip that
  says how much the partner does not hold yet leads with that dial.
- **Warnings stay words.** *Not getting through* and *dated ahead* are not steps toward delivered;
  they remain urgent chips beside the dial. A refused act has left the record and is listed apart.
- **Never a read state.** The dial says who holds an act, never whether the partner has looked.

## The party's own records

What follows the party to every cadron (their name and disclosures, the settings that travel, rates,
trusted publishers, set-asides, invitations made) is saved on this device at once and reaches their
other cadrons when they can be reached (`docs/architecture.md` § Portfolio). A screen that changes
one shows **Saving to your other cadrons…** while a change has yet to reach them, and nothing once it
has. It is never an alarm: a party with one cadron never sees it.

## Interaction

Cross-screen conventions, so thirty screens do not each invent one.

- **Anything tappable looks tappable**: a pressed state always; a trailing chevron on a row that
  opens something. Nothing that is not tappable wears either.
- **Touch targets**: 44pt minimum (48dp on Android), whatever the text size.
- **The on-screen keyboard** never makes a screen with a text field unusable: the field being typed
  into stays visible (the view scrolls rather than being covered), a tap on a control while the
  keyboard is up acts on the control rather than only dismissing the keyboard, and nothing needed
  to finish sits under the keyboard. On every Android version, edge-to-edge included.
- **Tally states and waiting-on** appear as filled chips, not inline gray text — the *waiting on me*
  case is what a party opened the app to find.
- **Icons lead.** Actions, settings rows, state chips, the direction of an amount and the tab bar
  each carry an icon, so a practiced party can move by shape. Every icon has a visible label or an
  explanation behind it ([Words and help](#words-and-help)), and an accessibility label always. An
  icon is never decoration and never stands in for a word that carries perspective (whose side a
  balance is on). The tab bar keeps its labels. A list that can be added to has a large `add` in
  the upper right.
- **No control leads nowhere.** An action whose screen is not built yet is absent, not a stub.
- **Accessibility** is not deferred: roles on anything actionable, selected state on the active tab,
  and an amount's direction in its label, not only in its color.
